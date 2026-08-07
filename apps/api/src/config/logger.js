/**
 * Structured logging.
 *
 * WHY NOT console.log
 * -------------------
 * `console.log` writes unstructured text and is synchronous on files/pipes,
 * which blocks the event loop. In production you need logs that a machine can
 * query -- "show me every 500 for user 8812 in the last hour" is impossible
 * against free-form strings but trivial against JSON fields.
 *
 * Pino writes newline-delimited JSON and is one of the fastest Node loggers
 * because it avoids building intermediate objects. In development that JSON is
 * unreadable to humans, so we pipe it through pino-pretty -- but ONLY in
 * development, because pretty-printing costs CPU and destroys machine
 * parseability.
 */
import pino from 'pino';

import { env } from './env.js';

/**
 * Fields scrubbed before anything reaches disk.
 *
 * This is a security control, not a nicety. Logs get shipped to third-party
 * aggregators, copied into support tickets, and retained for years. A password
 * or bearer token in a log line is a credential leak with a long tail -- and
 * the usual cause is an innocent `logger.info({ req })` or `logger.info(body)`.
 *
 * Redaction happens centrally so no individual call site has to remember.
 */
const REDACTED_PATHS = [
  // Incoming request material
  'req.headers.authorization',
  'req.headers.cookie',
  'req.body.password',
  'req.body.currentPassword',
  'req.body.newPassword',
  'req.body.confirmPassword',
  // Outgoing response material
  'res.headers["set-cookie"]',
  // Anything we might log directly, at any nesting depth
  'password',
  '*.password',
  'passwordHash',
  '*.passwordHash',
  'token',
  '*.token',
  'accessToken',
  '*.accessToken',
  'refreshToken',
  '*.refreshToken',
];

export const logger = pino({
  level: env.logLevel,

  // Every line carries these, so logs from multiple services stay
  // distinguishable once they land in a shared aggregator.
  base: {
    service: 'teamsync-api',
    env: env.nodeEnv,
  },

  // Default pino emits `"level": 30`. Emitting `"level": "info"` costs nothing
  // and makes raw logs readable without a decoder ring.
  formatters: {
    level: (label) => ({ level: label }),
  },

  // ISO-8601 instead of epoch millis: sortable, unambiguous, and directly
  // comparable against timestamps from the database and the browser.
  timestamp: pino.stdTimeFunctions.isoTime,

  redact: {
    paths: REDACTED_PATHS,
    censor: '[REDACTED]',
  },

  // Human-readable output locally; raw JSON everywhere else.
  ...(env.isDevelopment
    ? {
        transport: {
          target: 'pino-pretty',
          options: {
            colorize: true,
            translateTime: 'HH:MM:ss.l',
            ignore: 'pid,hostname,service,env',
            singleLine: false,
          },
        },
      }
    : {}),
});

/**
 * Creates a child logger that stamps every line with the same context.
 *
 * Used to bind a request id or a module name once, instead of repeating it in
 * every call. Child loggers are cheap -- pino pre-serialises the bound fields.
 *
 * @param {Record<string, unknown>} bindings Fields added to every line.
 * @returns {import('pino').Logger}
 */
export function createChildLogger(bindings) {
  return logger.child(bindings);
}
