/**
 * Process entry point: startup, signal handling, and graceful shutdown.
 *
 * WHY GRACEFUL SHUTDOWN IS NOT OPTIONAL
 * -------------------------------------
 * Every deploy stops the old process. If it dies instantly:
 *   - In-flight requests are severed mid-response, so users see failures caused
 *     purely by us shipping code.
 *   - A request that had already written to the database but not yet committed
 *     is rolled back, which can leave the client believing it succeeded.
 *   - Pooled MariaDB connections are abandoned rather than closed, so the server
 *     holds them until its own timeout expires.
 *
 * A graceful shutdown stops accepting NEW connections, lets in-flight ones
 * finish, then closes the pool. On Render or Railway this is the difference
 * between a deploy nobody notices and a burst of 502s on every release.
 */
import http from 'node:http';
import process from 'node:process';

import app from './app.js';
import { closePool, verifyDatabaseConnection } from './config/database.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';

const server = http.createServer(app);

/**
 * Guards against re-entrant shutdown.
 *
 * Ctrl+C twice sends SIGINT twice. Without this flag the second signal starts a
 * parallel shutdown, and both race to close the same pool -- which throws and
 * masks the original clean exit.
 */
let isShuttingDown = false;

/**
 * Stops the server and its dependencies in the correct order.
 *
 * @param {string} signal What triggered this, for the log line.
 * @param {number} [exitCode=0]
 */
async function shutdown(signal, exitCode = 0) {
  if (isShuttingDown) {
    logger.warn({ signal }, 'Shutdown already in progress, ignoring signal');
    return;
  }
  isShuttingDown = true;

  logger.info({ signal }, 'Shutdown initiated');

  /**
   * A hard deadline.
   *
   * `server.close()` waits for every open connection to end, and an HTTP
   * keep-alive connection can stay idle for a long time -- so without a timer the
   * process may never exit. The platform would then SIGKILL us after its own
   * grace period, which is exactly the abrupt death we are trying to avoid.
   * Better to force it ourselves, on our schedule, with a log line explaining why.
   *
   * `unref()` keeps this timer from being the reason the event loop stays alive.
   */
  const forceExitTimer = setTimeout(() => {
    logger.error(
      { timeoutMs: env.server.shutdownTimeoutMs },
      'Graceful shutdown timed out; forcing exit',
    );
    process.exit(1);
  }, env.server.shutdownTimeoutMs);
  forceExitTimer.unref();

  try {
    // 1. Stop accepting new connections. Existing ones keep being served.
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
    logger.info('HTTP server closed to new connections');

    // 2. Close the database pool. AFTER the server, so no in-flight request can
    //    find its connection yanked out from under it.
    await closePool();

    clearTimeout(forceExitTimer);
    logger.info('Shutdown complete');
    process.exit(exitCode);
  } catch (error) {
    logger.error({ err: error }, 'Error during shutdown');
    process.exit(1);
  }
}

/**
 * Boots the process.
 *
 * Dependencies are verified BEFORE listening. Binding the port first would mean
 * the load balancer sees an open socket, routes traffic to us, and every request
 * fails on a database we already knew was unreachable. Failing to start is the
 * honest outcome -- the platform then keeps the previous healthy version live.
 */
async function start() {
  try {
    await verifyDatabaseConnection();

    server.listen(env.server.port, () => {
      logger.info(
        {
          port: env.server.port,
          environment: env.nodeEnv,
          pid: process.pid,
        },
        `TeamSync API listening on http://localhost:${env.server.port}`,
      );
    });
  } catch (error) {
    logger.fatal({ err: error }, 'Failed to start: dependency check did not pass');
    // No graceful shutdown here -- nothing is serving yet, so there is nothing to
    // drain. Exit 1 tells the platform the deploy failed.
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// Signal handling
// ---------------------------------------------------------------------------

// SIGTERM is what orchestrators send to ask a process to stop. Render, Railway,
// Docker, and Kubernetes all send it before eventually resorting to SIGKILL.
process.on('SIGTERM', () => shutdown('SIGTERM'));

// SIGINT is Ctrl+C in development. Handling it identically means the path we
// exercise dozens of times a day locally is the same one production uses -- so a
// broken shutdown gets noticed immediately instead of during a deploy.
process.on('SIGINT', () => shutdown('SIGINT'));

/**
 * An unhandled promise rejection.
 *
 * Node terminates the process for these by default. We intercept only to log the
 * cause and drain cleanly, because the default death produces no structured log
 * line -- leaving you with a restarted container and no explanation.
 *
 * The process state is unknown at this point, so we do NOT keep serving. Exiting
 * is correct; an unhandled rejection means an invariant somewhere was violated.
 */
process.on('unhandledRejection', (reason) => {
  logger.fatal({ err: reason }, 'Unhandled promise rejection; shutting down');
  shutdown('unhandledRejection', 1);
});

/**
 * An uncaught exception.
 *
 * Same reasoning, more urgently. After one of these the process is definitively
 * in an undefined state -- a `finally` may not have run, a lock may still be held.
 * Continuing to serve requests risks corrupting data, so we log and leave.
 */
process.on('uncaughtException', (error) => {
  logger.fatal({ err: error }, 'Uncaught exception; shutting down');
  shutdown('uncaughtException', 1);
});

await start();
