/**
 * Attaches a correlation id and a scoped logger to every request.
 *
 * WHY
 * ---
 * In production, logs from concurrent requests interleave. Without a shared id,
 * "user reports a 500 at 14:32" is unanswerable: you cannot tell which of the
 * forty log lines around that timestamp belong to their request.
 *
 * With one, every line carries `requestId`, and the id is also returned in the
 * `X-Request-Id` response header -- so a user (or a frontend error report) can
 * quote it and you retrieve the exact trace.
 */
import { randomUUID } from 'node:crypto';

import { logger } from '../config/logger.js';

/** Cap on an inbound id we are willing to echo. */
const MAX_INBOUND_ID_LENGTH = 128;

/**
 * Only accept an inbound request id that is safe to log and echo.
 *
 * SECURITY: an attacker-controlled header lands in our log files and in a
 * response header. Two concrete risks if it is trusted blindly:
 *   - Log injection: a newline lets them forge log entries and hide activity.
 *   - Header injection: CR/LF could split the response (largely mitigated by
 *     Node itself, but validating is cheaper than relying on that).
 * So we allow only a conservative character set and length, and generate our own
 * id otherwise.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
function isSafeRequestId(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_INBOUND_ID_LENGTH &&
    /^[\w.:-]+$/.test(value)
  );
}

/**
 * Express middleware. Must be mounted before anything that logs.
 *
 * @type {import('express').RequestHandler}
 */
export function requestContext(req, res, next) {
  // Reuse an upstream id when present, so a trace spans the load balancer, this
  // API, and later the Python worker -- that is what makes distributed tracing
  // possible. Generate one when absent or untrustworthy.
  const inbound = req.get('x-request-id');
  req.id = isSafeRequestId(inbound) ? inbound : randomUUID();

  res.set('X-Request-Id', req.id);

  // A child logger pre-binds these fields, so no call site has to remember to
  // include them. Use `req.log` rather than the root logger inside handlers.
  req.log = logger.child({ requestId: req.id });

  // Monotonic clock, not Date.now(). `process.hrtime.bigint()` is unaffected by
  // NTP adjustments and system clock changes, so a duration can never come out
  // negative -- which does happen with wall-clock timing.
  req.startTime = process.hrtime.bigint();

  next();
}
