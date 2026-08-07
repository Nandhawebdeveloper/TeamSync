/**
 * Migration runner :: `npm run db:migrate` / `npm run db:migrate:status`
 *
 * WHY NOT AN ORM'S MIGRATION TOOL
 * -------------------------------
 * Because the schema is the most valuable and least reversible part of this
 * system, and hand-written SQL keeps it fully visible. ORM migration DSLs hide
 * the exact DDL being executed, and when you need a specific index type, a
 * generated column, or a FULLTEXT index, you end up writing raw SQL anyway --
 * through an abstraction that now obscures it.
 *
 * WHAT MAKES THIS PRODUCTION-GRADE RATHER THAN A FOR-LOOP
 * ------------------------------------------------------
 *   1. Applied migrations are recorded, so runs are idempotent.
 *   2. Checksums detect edits to already-applied files -- the single most
 *      common way schemas silently diverge between developers and production.
 *   3. An advisory lock prevents two concurrent deploys from migrating at once.
 *   4. Failures stop the run immediately and are never recorded as applied.
 *
 * AN HONEST LIMITATION
 * --------------------
 * MariaDB and MySQL have NO TRANSACTIONAL DDL. `CREATE TABLE` implicitly
 * commits, so a migration that fails on its 8th statement leaves the first 7
 * applied and cannot be rolled back. PostgreSQL can do this; MariaDB cannot.
 * There is no way to paper over it, so we mitigate instead: keep each migration
 * small, and fix forward with a new migration rather than editing a failed one.
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import mysql from 'mysql2/promise';

import { env } from '../config/env.js';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.join(currentDir, 'migrations');

/**
 * A named lock held in the database itself.
 *
 * Two CI runners deploying simultaneously would otherwise both see "migration
 * 003 not applied" and both try to run it. The second fails with a confusing
 * "table already exists" -- or worse, half-applies alongside the first.
 * MariaDB's GET_LOCK is cluster-wide and released automatically if the
 * connection dies, so a crashed deploy cannot leave the lock stuck forever.
 */
const LOCK_NAME = 'teamsync:migrations';
const LOCK_TIMEOUT_SECONDS = 30;

/** U+FEFF, the UTF-8 byte-order mark. See readMigrationFiles(). */
const BOM_CODE_POINT = 0xfeff;

/**
 * The ledger of what has run. Created before anything else, and never itself
 * managed by a migration (chicken and egg).
 */
const MIGRATIONS_TABLE_DDL = `
  CREATE TABLE IF NOT EXISTS schema_migrations (
    version      VARCHAR(255) NOT NULL,
    checksum     CHAR(64)     NOT NULL COMMENT 'SHA-256 of the file, LF-normalised',
    applied_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    execution_ms INT UNSIGNED NOT NULL,
    PRIMARY KEY (version)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
    COMMENT='Applied database migrations. Managed by src/db/migrate.js.'
`;

/**
 * Opens a dedicated connection using the PRIVILEGED migration account.
 *
 * Deliberately not the application pool:
 *   - Different credentials. Only this account may run DDL.
 *   - `multipleStatements: true`, which the app pool forbids as an injection
 *     hardening measure. A migration file is trusted source code we wrote, not
 *     user input, so the risk that setting guards against does not apply here.
 *   - A single connection, not a pool: the advisory lock is scoped to one
 *     connection, so every statement must run on that same one.
 *
 * @returns {Promise<import('mysql2/promise').Connection>}
 */
async function createMigrationConnection() {
  return mysql.createConnection({
    host: env.db.host,
    port: env.db.port,
    database: env.db.name,
    user: env.dbMigration.user,
    password: env.dbMigration.password,
    multipleStatements: true,
    charset: 'utf8mb4_unicode_ci',
    timezone: 'Z',
    // Schema changes on large tables can legitimately take minutes. The default
    // would abort a long ALTER halfway, which is the worst outcome given DDL
    // cannot be rolled back.
    connectTimeout: 30_000,
  });
}

/**
 * Reads and hashes every `.sql` file in the migrations directory.
 *
 * Files are sorted lexicographically, which is why they are named with a
 * zero-padded numeric prefix (`001_`, `002_`). Without padding, `10_x` sorts
 * before `9_x` and migrations run out of order.
 *
 * @returns {Promise<Array<{version: string, checksum: string, sql: string}>>}
 */
async function readMigrationFiles() {
  const entries = await fs.readdir(MIGRATIONS_DIR, { withFileTypes: true });

  const fileNames = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.sql'))
    .map((entry) => entry.name)
    .sort();

  return Promise.all(
    fileNames.map(async (fileName) => {
      const raw = await fs.readFile(path.join(MIGRATIONS_DIR, fileName), 'utf8');

      // Normalise before hashing, so byte-level differences that do not change
      // the SQL cannot raise a false "migration was modified" alarm:
      //
      //   * CRLF -> LF, because git's autocrlf checks the same file out with
      //     CRLF on Windows and LF on Linux. Without this, every deploy from CI
      //     would flag every migration a developer touched on Windows.
      //   * Strip a leading UTF-8 BOM (U+FEFF). Several Windows editors and
      //     PowerShell's `Set-Content -Encoding utf8` prepend one invisibly.
      //     It changes the hash while changing nothing you can see in a diff,
      //     which is a genuinely maddening thing to debug.
      // The BOM is matched by numeric code point rather than as a literal
      // character, because a literal BOM in this source file would itself be
      // invisible -- the exact failure mode being defended against.
      const withoutBom = raw.codePointAt(0) === BOM_CODE_POINT ? raw.slice(1) : raw;
      const normalised = withoutBom.replace(/\r\n/g, '\n');

      return {
        version: fileName,
        checksum: crypto.createHash('sha256').update(normalised, 'utf8').digest('hex'),
        sql: normalised,
      };
    }),
  );
}

/**
 * @param {import('mysql2/promise').Connection} connection
 * @returns {Promise<Map<string, {checksum: string, appliedAt: Date}>>}
 */
async function getAppliedMigrations(connection) {
  const [rows] = await connection.query(
    'SELECT version, checksum, applied_at AS appliedAt FROM schema_migrations',
  );
  return new Map(rows.map((row) => [row.version, row]));
}

/**
 * Fails the run if an already-applied migration file has been edited.
 *
 * This is the check that keeps environments honest. Editing an applied
 * migration is invisible locally -- your database already has the change -- but
 * a colleague who has not run it yet gets the new version, and production may
 * get neither. The two schemas drift apart with no error anywhere, and you find
 * out weeks later from a production-only bug.
 *
 * The correct workflow is always: never edit an applied migration; add a new one.
 *
 * @param {Array<{version: string, checksum: string}>} files
 * @param {Map<string, {checksum: string}>} applied
 */
function assertNoChecksumDrift(files, applied) {
  const drifted = files.filter(
    (file) => applied.has(file.version) && applied.get(file.version).checksum !== file.checksum,
  );

  if (drifted.length > 0) {
    const list = drifted.map((file) => `  - ${file.version}`).join('\n');
    throw new Error(
      `These migrations were already applied but their files have changed:\n${list}\n\n` +
        'Editing an applied migration causes silent schema drift between environments.\n' +
        'Revert the edit and add a NEW migration with your change instead.',
    );
  }

  // The reverse case: recorded in the database but the file is gone. Usually a
  // bad rebase or a branch switch, and it means the code no longer describes
  // the schema it is running against.
  const fileVersions = new Set(files.map((file) => file.version));
  const orphaned = [...applied.keys()].filter((version) => !fileVersions.has(version));

  if (orphaned.length > 0) {
    const list = orphaned.map((version) => `  - ${version}`).join('\n');
    throw new Error(
      `The database records migrations that no longer exist on disk:\n${list}\n\n` +
        'You are probably on the wrong branch, or a migration file was deleted.',
    );
  }
}

/**
 * Takes the advisory lock, or throws if another process holds it.
 *
 * GET_LOCK returns 1 on success, 0 on timeout, NULL on error.
 *
 * @param {import('mysql2/promise').Connection} connection
 */
async function acquireLock(connection) {
  const [rows] = await connection.query('SELECT GET_LOCK(?, ?) AS acquired', [
    LOCK_NAME,
    LOCK_TIMEOUT_SECONDS,
  ]);

  if (rows[0].acquired !== 1) {
    throw new Error(
      `Could not acquire the migration lock within ${LOCK_TIMEOUT_SECONDS}s. ` +
        'Another migration run is probably in progress.',
    );
  }
}

/**
 * @param {import('mysql2/promise').Connection} connection
 */
async function releaseLock(connection) {
  await connection.query('SELECT RELEASE_LOCK(?)', [LOCK_NAME]);
}

/**
 * Applies every pending migration, in order.
 *
 * @param {import('mysql2/promise').Connection} connection
 */
async function runPendingMigrations(connection) {
  const files = await readMigrationFiles();
  const applied = await getAppliedMigrations(connection);

  assertNoChecksumDrift(files, applied);

  const pending = files.filter((file) => !applied.has(file.version));

  if (pending.length === 0) {
    console.log(`Database is up to date (${applied.size} migration(s) applied).`);
    return;
  }

  console.log(`Applying ${pending.length} migration(s)...\n`);

  for (const migration of pending) {
    const startedAt = process.hrtime.bigint();

    try {
      await connection.query(migration.sql);
    } catch (error) {
      // Not recorded as applied, so a rerun will retry it. But remember DDL
      // already committed statement-by-statement, so the retry may now fail on
      // an object that got created before the error. The message says so
      // explicitly rather than letting the next run confuse the developer.
      throw new Error(
        `Migration "${migration.version}" failed: ${error.message}\n\n` +
          'MariaDB cannot roll back DDL, so earlier statements in this file may ' +
          'have been applied. Inspect the schema before retrying.',
      );
    }

    const durationMs = Number((process.hrtime.bigint() - startedAt) / 1_000_000n);

    await connection.query(
      'INSERT INTO schema_migrations (version, checksum, execution_ms) VALUES (?, ?, ?)',
      [migration.version, migration.checksum, durationMs],
    );

    console.log(`  applied  ${migration.version}  (${durationMs}ms)`);
  }

  console.log(`\nDone. ${pending.length} migration(s) applied.`);
}

/**
 * Prints which migrations have run and which are pending.
 *
 * @param {import('mysql2/promise').Connection} connection
 */
async function printStatus(connection) {
  const files = await readMigrationFiles();
  const applied = await getAppliedMigrations(connection);

  if (files.length === 0) {
    console.log('No migration files found.');
    return;
  }

  console.log('\nStatus          Migration');
  console.log('--------------  ------------------------------------------------');

  for (const file of files) {
    const record = applied.get(file.version);

    let status = 'PENDING       ';
    if (record) {
      status = record.checksum === file.checksum ? 'applied       ' : 'MODIFIED (!)  ';
    }

    console.log(`${status}  ${file.version}`);
  }

  const pendingCount = files.filter((file) => !applied.has(file.version)).length;
  console.log(`\n${files.length} total, ${pendingCount} pending.\n`);
}

/**
 * CLI entry point.
 *
 * The connection is closed in a `finally` so the process exits cleanly instead
 * of hanging on an open socket -- and so the advisory lock is always released.
 */
async function main() {
  const command = process.argv[2] ?? 'up';

  if (!['up', 'status'].includes(command)) {
    console.error(`Unknown command "${command}". Expected "up" or "status".`);
    process.exit(1);
  }

  let connection;

  // A local flag rather than assigning `process.exitCode` from inside the async
  // catch block. Two reasons: mutating a shared global across an await boundary
  // is the race that ESLint's require-atomic-updates warns about, and calling
  // process.exit() here would terminate before the `finally` below releases the
  // advisory lock and closes the socket -- leaving the next deploy to wait out
  // the lock timeout for no reason.
  let failed = false;

  try {
    connection = await createMigrationConnection();
    await connection.query(MIGRATIONS_TABLE_DDL);

    if (command === 'status') {
      await printStatus(connection);
      return;
    }

    await acquireLock(connection);
    try {
      await runPendingMigrations(connection);
    } finally {
      await releaseLock(connection);
    }
  } catch (error) {
    console.error(`\n[migrate] ${error.message}\n`);
    failed = true;
  } finally {
    await connection?.end();
  }

  if (failed) {
    process.exit(1);
  }
}

await main();
