/**
 * MariaDB connection pool and transaction helper.
 *
 * WHY A POOL AND NOT A CONNECTION
 * -------------------------------
 * A TCP connect plus authentication handshake costs several milliseconds. Doing
 * that per HTTP request would dominate our response time. A single shared
 * connection is worse still: MariaDB executes one statement per connection at a
 * time, so every request would serialise behind every other request.
 *
 * A pool keeps N warm connections and hands them out. Requests beyond N queue
 * briefly instead of failing. Counter-intuitively, a SMALL pool usually beats a
 * large one: the database has a finite number of cores and disks, and 200
 * concurrent queries do not run faster than 10 -- they just thrash and add
 * context-switching overhead. Queue at the app, not at the database.
 */
import mysql from 'mysql2/promise';

import { env } from './env.js';
import { logger } from './logger.js';

/**
 * The strict SQL mode this application requires.
 *
 * Our XAMPP MariaDB ships with a permissive sql_mode that SILENTLY TRUNCATES
 * over-long strings and coerces invalid values instead of raising an error.
 * Inserting a 300-character title into VARCHAR(255) would store 255 characters
 * and report success -- silent data loss, the worst kind of bug.
 *
 * We do NOT fix this by editing the server's my.ini, for two reasons:
 *   1. That config is shared with every other project on this machine, and
 *      tightening it could break them.
 *   2. We do not control our production host's global config either. An
 *      application that depends on server-side configuration it cannot see is
 *      fragile by construction.
 *
 * Instead the app asserts its own contract on every connection. The guarantee
 * then travels with the code, which is what makes it reliable.
 */
const SESSION_SQL_MODE = [
  'STRICT_TRANS_TABLES', // Error (not truncate) on bad data in transactional tables
  'STRICT_ALL_TABLES', // Same for non-transactional tables
  'NO_ZERO_IN_DATE', // Reject '2026-00-15'
  'NO_ZERO_DATE', // Reject '0000-00-00'
  'ERROR_FOR_DIVISION_BY_ZERO', // x/0 raises instead of returning NULL
  'NO_AUTO_VALUE_ON_ZERO', // Inserting 0 into AUTO_INCREMENT is an error, not "next value"
  'NO_ENGINE_SUBSTITUTION', // Fail if InnoDB is unavailable rather than silently using MyISAM
].join(',');

export const pool = mysql.createPool({
  host: env.db.host,
  port: env.db.port,
  user: env.db.user,
  password: env.db.password,
  database: env.db.name,

  // --- Pool sizing ---------------------------------------------------------
  connectionLimit: env.db.connectionLimit,
  waitForConnections: true, // Queue when saturated instead of throwing immediately
  queueLimit: 0, // 0 = unbounded queue; we bound concurrency with rate limiting
  connectTimeout: 10_000,

  // Long-lived pools sit idle at night. Cloud load balancers and NAT gateways
  // silently drop idle TCP connections, and the app only discovers this on the
  // next query -- as a confusing ECONNRESET. Keepalive probes prevent that.
  enableKeepAlive: true,
  keepAliveInitialDelay: 10_000,

  // --- Correctness settings (each one prevents a specific class of bug) -----

  // SECURITY: with multipleStatements enabled, a single injection point lets an
  // attacker append `; DROP TABLE users`. Disabling it means even a successful
  // injection is confined to the one statement being built. Defence in depth --
  // we also use parameterised queries everywhere. The migration runner needs
  // multi-statement support, so it opens its OWN connection; see src/db/migrate.js.
  multipleStatements: false,

  // CRITICAL: we store all DATETIME values in UTC. Without this, mysql2 parses
  // a DATETIME using the Node process's LOCAL timezone, so a row written as
  // 09:00 UTC comes back as a Date meaning 09:00 IST -- a silent 5h30m error
  // that only appears on machines outside UTC. 'Z' tells mysql2 the server
  // speaks UTC.
  timezone: 'Z',

  // BIGINT UNSIGNED exceeds JavaScript's safe integer range (2^53-1). These two
  // settings return a Number when the value fits exactly and a String when it
  // does not, so an id can never be silently rounded. Our ids will not realistically
  // reach 2^53, but the failure mode -- two different rows mapping to one id --
  // is severe enough to guard against for free.
  supportBigNumbers: true,
  bigNumberStrings: false,

  // Return DATE/DATETIME as JS Date objects (not strings) so date arithmetic
  // and JSON serialisation to ISO-8601 both behave predictably.
  dateStrings: false,

  // Allows `WHERE id = :id` instead of positional `?`. With 15 parameters,
  // positional placeholders become a counting exercise where a transposed pair
  // is a silent logic bug that still executes.
  namedPlaceholders: true,

  charset: 'utf8mb4_unicode_ci',
});

/**
 * Apply the session contract to every physical connection the pool creates.
 *
 * IMPORTANT API DETAIL: even though we imported 'mysql2/promise', the
 * 'connection' event hands us the RAW CALLBACK-STYLE connection, not a
 * promise-wrapped one. Calling `connection.query()` here returns a Query
 * emitter, not a thenable -- awaiting it throws. So this handler uses the
 * callback API deliberately; it is not an oversight.
 *
 * Ordering is still guaranteed without awaiting: `query()` enqueues
 * synchronously on the connection's command queue, and MariaDB executes one
 * command at a time per connection. Both SETs therefore complete before any
 * application query on this same connection.
 *
 * The sql_mode string is interpolated from a hardcoded module constant, never
 * from user input, so there is no injection surface. (Session variable names
 * and SQL keywords cannot be parameterised with `?` in any case.)
 */
pool.on('connection', (connection) => {
  /**
   * If the contract cannot be applied, the connection would silently serve
   * queries under the wrong guarantees -- worse than failing. So we log loudly
   * and destroy it; the pool creates a replacement on the next request.
   */
  const failFast = (statement) => (error) => {
    if (!error) return;
    logger.error(
      { err: error, statement },
      'Failed to apply session contract to a new database connection; destroying it',
    );
    connection.destroy();
  };

  connection.query(
    `SET SESSION sql_mode = '${SESSION_SQL_MODE}', SESSION time_zone = '+00:00'`,
    failFast('sql_mode/time_zone'),
  );

  // MariaDB defaults to REPEATABLE READ, which takes gap locks on range scans in
  // InnoDB. Our hottest write paths -- reordering Kanban cards and appending
  // chat messages -- do exactly the concurrent range-adjacent inserts that gap
  // locks turn into deadlocks.
  //
  // READ COMMITTED locks only rows actually touched, which cuts contention
  // sharply, and it matches what most developers intuitively assume a
  // transaction does.
  //
  // The trade-off is real and accepted deliberately: two identical SELECTs
  // inside one transaction may return different data. Where we need a stable
  // read we take an explicit lock with `SELECT ... FOR UPDATE` -- for example
  // when incrementing a project's task counter to mint "TS-101".
  //
  // We use the STANDARD SQL statement rather than assigning a system variable,
  // because the variable name is not portable: MariaDB 10.4 only knows
  // `tx_isolation` (`transaction_isolation` arrived in 11.1), while MySQL 8
  // removed `tx_isolation` and only knows `transaction_isolation`. This
  // statement is valid on all of them.
  connection.query(
    'SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED',
    failFast('isolation level'),
  );
});

/**
 * Confirms the database is reachable AND that our session contract took effect.
 *
 * Called during startup. A plain `SELECT 1` would only prove connectivity; it
 * would happily pass while strict mode was silently absent. Asserting the
 * settings we depend on turns a subtle data-corruption risk into a boot failure.
 *
 * @returns {Promise<{version: string, sqlMode: string, timeZone: string}>}
 * @throws {Error} If unreachable, or if the session contract was not applied.
 */
export async function verifyDatabaseConnection() {
  const [rows] = await pool.query(
    'SELECT VERSION() AS version, @@session.sql_mode AS sqlMode, @@session.time_zone AS timeZone',
  );
  const info = rows[0];

  if (!info.sqlMode.includes('STRICT_TRANS_TABLES')) {
    throw new Error(
      `Database session is not in strict mode (sql_mode="${info.sqlMode}"). ` +
        'Refusing to start: writes could be silently truncated.',
    );
  }

  if (info.timeZone !== '+00:00') {
    throw new Error(
      `Database session timezone is "${info.timeZone}", expected "+00:00". ` +
        'Refusing to start: timestamps would be stored inconsistently.',
    );
  }

  logger.info({ version: info.version, timeZone: info.timeZone }, 'Database connection verified');

  return info;
}

/**
 * Runs `handler` inside a single transaction on a single connection.
 *
 * WHY A HELPER
 * ------------
 * Hand-written transactions leak connections. The bug is always the same: an
 * early `return` or a thrown error skips `release()`, the pool loses a slot,
 * and after `connectionLimit` occurrences the app hangs forever with no error
 * message. Centralising it in a `finally` block makes that impossible.
 *
 * Every statement in `handler` MUST use the passed connection. Using the pool
 * inside a transaction silently acquires a DIFFERENT connection, so that
 * statement runs outside the transaction and will not be rolled back -- a
 * genuinely nasty bug because the happy path looks correct.
 *
 * NOTE ON DDL: MariaDB has no transactional DDL. CREATE/ALTER/DROP implicitly
 * commit, so schema changes cannot be rolled back this way. This helper is for
 * DML only.
 *
 * @template T
 * @param {(connection: import('mysql2/promise').PoolConnection) => Promise<T>} handler
 * @returns {Promise<T>} Whatever `handler` resolves to, after COMMIT.
 */
export async function withTransaction(handler) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();
    const result = await handler(connection);
    await connection.commit();
    return result;
  } catch (error) {
    // Rollback can itself fail (for instance if the connection already died).
    // We must not let that error mask the ORIGINAL failure, which is the one
    // that explains what actually went wrong.
    try {
      await connection.rollback();
    } catch (rollbackError) {
      logger.error({ err: rollbackError }, 'Transaction rollback failed');
    }
    throw error;
  } finally {
    // Returns the connection to the pool. Runs on every path -- success,
    // handled error, and rethrow.
    connection.release();
  }
}

/**
 * Closes every pooled connection. Called during graceful shutdown so in-flight
 * queries finish and the database is not left holding sockets from a dead process.
 *
 * @returns {Promise<void>}
 */
export async function closePool() {
  await pool.end();
  logger.info('Database pool closed');
}
