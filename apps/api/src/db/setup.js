/**
 * Database bootstrap :: `npm run db:setup`
 *
 * Creates the `teamsync` database and its two least-privilege roles, reading
 * every credential from the environment.
 *
 * WHY THIS REPLACED A PLAIN .sql FILE
 * -----------------------------------
 * The original version of this step was a committed SQL script with the
 * passwords written inline. That is a genuine security defect, and a
 * particularly instructive one because it looks harmless: the file has to
 * contain the password somewhere, so writing it in seems unavoidable.
 *
 * It is not. Secrets belong in the environment -- which is gitignored -- and the
 * code that needs them reads them at run time. The rule is absolute: NOTHING a
 * git repository tracks may contain a credential, because git history is
 * effectively permanent and public repositories are indexed by credential
 * scanners within minutes.
 *
 * This script is idempotent and doubles as the rotation tool: change a password
 * in .env, re-run it, and the ALTER USER statements below bring the server into
 * line. That matters because rotation is the ONLY remedy once a secret has
 * leaked -- you cannot un-publish it.
 */
import process from 'node:process';

import mysql from 'mysql2/promise';

import { env } from '../config/env.js';

/**
 * Root credentials are read directly from process.env rather than from our
 * validated `env` object, because they are needed ONLY by this script. Adding
 * them to the application's schema would mean the API refuses to boot without
 * privileged credentials it must never possess.
 */
const rootUser = process.env.DB_ROOT_USER ?? 'root';
const rootPassword = process.env.DB_ROOT_PASSWORD ?? '';

/**
 * Both hosts are provisioned. MariaDB matches grants on the RESOLVED client
 * host, and a TCP connection from a Node driver may present as 'localhost' or
 * '127.0.0.1' depending on DNS. Creating both avoids an "Access denied" that has
 * nothing to do with the password.
 */
const HOSTS = ['localhost', '127.0.0.1'];

/**
 * Escapes a value as a SQL string literal.
 *
 * User and password cannot be supplied as `?` placeholders: MySQL's prepared
 * statement protocol does not allow parameters in DDL like CREATE USER. So we
 * escape explicitly with the driver's own escaper rather than interpolating
 * raw -- a password containing a quote would otherwise break the statement, or
 * worse, alter it.
 *
 * @param {string} value
 * @returns {string}
 */
function quote(value) {
  return mysql.escape(value);
}

/**
 * Creates the account if absent, then forces its password to match the
 * environment.
 *
 * `CREATE USER IF NOT EXISTS` alone is not enough: it silently does nothing when
 * the user already exists, so a rotated password in .env would never reach the
 * server and you would get an authentication failure with no explanation. The
 * ALTER is what makes this both idempotent AND a rotation tool.
 *
 * @param {import('mysql2/promise').Connection} connection
 * @param {string} user
 * @param {string} password
 * @param {string[]} privileges
 */
async function provisionRole(connection, user, password, privileges) {
  for (const host of HOSTS) {
    const account = `${quote(user)}@${quote(host)}`;

    await connection.query(`CREATE USER IF NOT EXISTS ${account} IDENTIFIED BY ${quote(password)}`);
    await connection.query(`ALTER USER ${account} IDENTIFIED BY ${quote(password)}`);

    // Privileges are scoped to this one database -- never *.* -- so even the
    // migration role cannot touch other schemas on the same server.
    await connection.query(
      `GRANT ${privileges.join(', ')} ON ${mysql.escapeId(env.db.name)}.* TO ${account}`,
    );
  }

  console.log(`  provisioned  ${user}  (${privileges.join(', ')})`);
}

async function main() {
  let connection;

  try {
    connection = await mysql.createConnection({
      host: env.db.host,
      port: env.db.port,
      user: rootUser,
      password: rootPassword,
      multipleStatements: false,
    });

    console.log(`\nConnected to ${env.db.host}:${env.db.port} as ${rootUser}\n`);

    // utf8mb4 is mandatory: the 3-byte `utf8` charset cannot store 4-byte
    // codepoints, so emoji reactions would be rejected or corrupted.
    await connection.query(
      `CREATE DATABASE IF NOT EXISTS ${mysql.escapeId(env.db.name)}
         CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`,
    );
    console.log(`  database     ${env.db.name}  (utf8mb4 / utf8mb4_unicode_ci)`);

    // The long-running API process. Deliberately has NO CREATE/ALTER/DROP, so a
    // SQL injection bug cannot reshape or destroy the schema.
    await provisionRole(connection, env.db.user, env.db.password, [
      'SELECT',
      'INSERT',
      'UPDATE',
      'DELETE',
      'EXECUTE',
    ]);

    // Used only by the migration runner at deploy time.
    await provisionRole(connection, env.dbMigration.user, env.dbMigration.password, [
      'ALL PRIVILEGES',
    ]);

    await connection.query('FLUSH PRIVILEGES');

    console.log('\nDone. Run `npm run db:migrate` next.\n');
  } catch (error) {
    console.error(`\n[db:setup] ${error.message}\n`);
    if (error.code === 'ER_ACCESS_DENIED_ERROR') {
      console.error(
        'Set DB_ROOT_USER and DB_ROOT_PASSWORD in apps/api/.env if your root account has a password.\n',
      );
    }
    process.exitCode = 1;
  } finally {
    await connection?.end();
  }
}

await main();
