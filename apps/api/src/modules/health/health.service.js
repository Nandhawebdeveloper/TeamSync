/**
 * Health check logic.
 *
 * LIVENESS vs READINESS -- WHY THEY ARE DIFFERENT ENDPOINTS
 * -------------------------------------------------------
 * Conflating them causes a specific, well-known outage pattern.
 *
 *   LIVENESS  = "is this process alive?" Checks nothing external. If it fails,
 *               the platform RESTARTS the container.
 *
 *   READINESS = "can this process serve traffic right now?" Checks dependencies.
 *               If it fails, the load balancer stops SENDING traffic but the
 *               process keeps running.
 *
 * Now suppose the database has a brief hiccup and we only had one endpoint that
 * checked the database. Every instance reports unhealthy, so the platform
 * restarts all of them simultaneously. They come back up and hammer the
 * recovering database with a thundering herd of fresh connections, which keeps it
 * down, which fails the checks again. A transient blip becomes a full outage
 * amplified by the orchestrator.
 *
 * Split correctly, the same blip pulls instances out of rotation until the
 * database recovers, then puts them back. Nothing restarts.
 */
import { pool } from '../../config/database.js';
import { env } from '../../config/env.js';

/** Fixed at module load, so every check reports uptime from the same origin. */
const startedAt = new Date();

/**
 * How long we wait for the database before declaring it unreachable.
 *
 * Deliberately short. A health endpoint that blocks for 10 seconds is worse than
 * one that fails fast: the load balancer's own probe times out, so we get
 * counted as down anyway, having held a connection the whole time.
 */
const DB_CHECK_TIMEOUT_MS = 2_000;

/**
 * Liveness: the event loop is turning and we can build a response.
 *
 * Checks nothing external, by design.
 *
 * @returns {{status: 'ok', uptimeSeconds: number, startedAt: string}}
 */
export function getLiveness() {
  return {
    status: 'ok',
    uptimeSeconds: Math.floor(process.uptime()),
    startedAt: startedAt.toISOString(),
  };
}

/**
 * Pings the database with a bounded wait.
 *
 * `SELECT 1` is the right probe: it proves the connection is usable and the
 * server is answering queries, without touching application tables or taking
 * locks. Querying a real table instead would make the health check fail whenever
 * that table is locked by a migration, which is not what we are measuring.
 *
 * @returns {Promise<{status: 'up'|'down', latencyMs?: number, error?: string}>}
 */
async function checkDatabase() {
  const startedHrTime = process.hrtime.bigint();

  // Promise.race gives us a hard ceiling. Without it, a hung TCP connection
  // makes this hang for the driver's full connectTimeout.
  let timeoutId;
  const timeout = new Promise((_resolve, reject) => {
    timeoutId = setTimeout(
      () => reject(new Error(`Database did not respond within ${DB_CHECK_TIMEOUT_MS}ms`)),
      DB_CHECK_TIMEOUT_MS,
    );
  });

  try {
    await Promise.race([pool.query('SELECT 1'), timeout]);

    return {
      status: 'up',
      latencyMs: Math.round(Number(process.hrtime.bigint() - startedHrTime) / 1_000_000),
    };
  } catch (error) {
    return { status: 'down', error: error.message };
  } finally {
    // Always clear the timer. Leaving it pending keeps the event loop alive and
    // would delay graceful shutdown by up to DB_CHECK_TIMEOUT_MS.
    clearTimeout(timeoutId);
  }
}

/**
 * Readiness: every dependency required to serve requests is reachable.
 *
 * @returns {Promise<{status: 'ok'|'degraded', checks: object}>}
 */
export async function getReadiness() {
  const database = await checkDatabase();

  return {
    status: database.status === 'up' ? 'ok' : 'degraded',
    checks: { database },
  };
}

/**
 * Full diagnostic view, for humans and dashboards.
 *
 * Note what is NOT here: no database name, host, credentials, dependency
 * versions, or environment variables. Health endpoints are frequently left
 * unauthenticated, so anything exposed here should be assumed public. The Node
 * version and environment name are low value to an attacker and genuinely useful
 * when debugging a deploy.
 *
 * @returns {Promise<object>}
 */
export async function getHealth() {
  const readiness = await getReadiness();
  const liveness = getLiveness();

  return {
    status: readiness.status,
    environment: env.nodeEnv,
    uptimeSeconds: liveness.uptimeSeconds,
    startedAt: liveness.startedAt,
    nodeVersion: process.version,
    checks: readiness.checks,
  };
}
