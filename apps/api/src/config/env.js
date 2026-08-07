/**
 * Environment configuration :: parsed, validated, and frozen once at boot.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * The naive approach is to read `process.env.DB_HOST` wherever you need it.
 * That fails in three ways that all show up in production, never locally:
 *
 *   1. A missing variable becomes `undefined` and surfaces 40 minutes later as
 *      a confusing downstream error ("connect ECONNREFUSED undefined:NaN")
 *      instead of a clear boot failure.
 *   2. Everything in `process.env` is a STRING. `PORT` is "4000", not 4000,
 *      and `process.env.DEBUG === 'false'` is truthy. Coercion bugs are silent.
 *   3. There is no single place to discover what the app actually needs.
 *
 * So we do the opposite: validate the whole environment ONCE, crash loudly if
 * anything is wrong, and export a typed, immutable object. This is the
 * fail-fast principle -- an app with bad config should refuse to start rather
 * than accept traffic and misbehave.
 */
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import dotenv from 'dotenv';
import { z } from 'zod';

// `import.meta.url` is the ESM equivalent of CommonJS `__filename`. We resolve
// the .env path relative to THIS FILE rather than relative to process.cwd(),
// because cwd depends on how the process was launched (from the repo root via
// an npm workspace script, from apps/api directly, or from a Docker WORKDIR).
// Anchoring to the module makes the lookup deterministic.
const currentDir = path.dirname(fileURLToPath(import.meta.url));

dotenv.config({ path: path.resolve(currentDir, '../../.env'), quiet: true });

/**
 * A single source of truth for what the API requires to run.
 *
 * `z.coerce.number()` is used for numeric vars because env values are strings.
 * Defaults are supplied only where a sensible one exists -- notably there is NO
 * default for database credentials. Defaulting a password to '' would let the
 * app boot in a broken state, which is exactly what we are trying to prevent.
 */
const envSchema = z.object({
  // --- Runtime -------------------------------------------------------------
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().max(65535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  // --- HTTP ----------------------------------------------------------------
  // Comma-separated allowlist. NOT a wildcard: `Access-Control-Allow-Origin: *`
  // cannot be combined with credentials, and it would let any site on the
  // internet call our API with a logged-in user's cookies.
  CORS_ORIGINS: z
    .string()
    .default('http://localhost:5173')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),

  // Caps the JSON body Express will parse. Without a limit, one request with a
  // 500 MB body exhausts memory -- a trivial denial of service.
  BODY_LIMIT: z.string().default('1mb'),

  // How many proxies sit in front of us. Render/Vercel terminate TLS and
  // forward X-Forwarded-For; if Express does not trust the proxy, every request
  // appears to come from the proxy's IP and rate limiting collapses into one
  // shared bucket. Trusting blindly is equally wrong -- a client could then
  // spoof the header to evade limits. So it is an explicit count.
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(0),

  // --- Rate limiting -------------------------------------------------------
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(300),
  // Auth endpoints get a much tighter budget: they are the target of credential
  // stuffing, and a legitimate user never needs 300 login attempts a minute.
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),

  // Grace period for in-flight requests to finish during shutdown.
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().positive().default(10_000),

  // --- Database: application role (DML only) -------------------------------
  DB_HOST: z.string().min(1, 'DB_HOST is required'),
  DB_PORT: z.coerce.number().int().positive().max(65535).default(3306),
  DB_NAME: z.string().min(1, 'DB_NAME is required'),
  DB_USER: z.string().min(1, 'DB_USER is required'),
  DB_PASSWORD: z.string().min(1, 'DB_PASSWORD is required'),

  // Pool size. Bounded at 100 because the ceiling that matters is the SERVER's
  // max_connections (151 by default), shared across every app instance. A pool
  // of 200 per instance does not make the database faster; it makes it refuse
  // connections. Small pools with queueing outperform large pools under load.
  DB_CONNECTION_LIMIT: z.coerce.number().int().positive().max(100).default(10),

  // --- Database: migration role (DDL) --------------------------------------
  DB_MIGRATION_USER: z.string().min(1, 'DB_MIGRATION_USER is required'),
  DB_MIGRATION_PASSWORD: z.string().min(1, 'DB_MIGRATION_PASSWORD is required'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  // We intentionally use console.error, not our logger: the logger itself
  // depends on this module, so it does not exist yet. Reporting EVERY invalid
  // variable at once (rather than throwing on the first) means one restart
  // tells the developer everything that is wrong.
  const issues = parsed.error.issues
    .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
    .join('\n');

  console.error(
    `\n[env] Invalid environment configuration. Refusing to start.\n\n${issues}\n\n` +
      `Copy apps/api/.env.example to apps/api/.env and fill in the values.\n`,
  );
  process.exit(1);
}

const raw = parsed.data;

/**
 * Grouped config object.
 *
 * Nesting (`env.db.host`) instead of a flat map (`env.DB_HOST`) is a small
 * thing that pays off: consumers destructure one cohesive group, and it stays
 * readable as the surface grows past 40 variables.
 *
 * `Object.freeze` prevents accidental mutation at runtime. Configuration is an
 * input to the program, not mutable state -- if some module could rewrite
 * `env.db.name`, that becomes an untraceable bug. Note freeze is shallow, so we
 * freeze each nested object too.
 */
export const env = Object.freeze({
  nodeEnv: raw.NODE_ENV,
  isDevelopment: raw.NODE_ENV === 'development',
  isTest: raw.NODE_ENV === 'test',
  isProduction: raw.NODE_ENV === 'production',

  logLevel: raw.LOG_LEVEL,

  server: Object.freeze({
    port: raw.PORT,
    corsOrigins: Object.freeze(raw.CORS_ORIGINS),
    bodyLimit: raw.BODY_LIMIT,
    trustProxy: raw.TRUST_PROXY,
    shutdownTimeoutMs: raw.SHUTDOWN_TIMEOUT_MS,
  }),

  rateLimit: Object.freeze({
    windowMs: raw.RATE_LIMIT_WINDOW_MS,
    max: raw.RATE_LIMIT_MAX,
    authMax: raw.AUTH_RATE_LIMIT_MAX,
  }),

  db: Object.freeze({
    host: raw.DB_HOST,
    port: raw.DB_PORT,
    name: raw.DB_NAME,
    user: raw.DB_USER,
    password: raw.DB_PASSWORD,
    connectionLimit: raw.DB_CONNECTION_LIMIT,
  }),

  // Separate credentials for schema changes. Kept apart from `db` so it is
  // obvious at the call site when code is using the privileged account -- and
  // so a code review catches it immediately if the request path ever does.
  dbMigration: Object.freeze({
    user: raw.DB_MIGRATION_USER,
    password: raw.DB_MIGRATION_PASSWORD,
  }),
});
