/**
 * Access logging.
 *
 * WHY NOT MORGAN
 * --------------
 * Morgan writes a formatted STRING. That means our structured JSON logs would be
 * interleaved with unstructured text, so "p95 latency for POST /api/tasks"
 * becomes a regex exercise instead of a field query. Logging through pino with
 * real fields keeps everything queryable, and it is roughly 15 lines.
 *
 * WHY LOG ON 'finish' RATHER THAN UP FRONT
 * ----------------------------------------
 * One line per request, not two. Logging on arrival cannot include the status or
 * the duration -- the two things you actually search by -- and doubles log volume
 * for no benefit. `res.on('finish')` fires once the response is flushed.
 */

/**
 * Chooses a log level from the response status.
 *
 * Server errors are `error`, client errors are `warn`, everything else `info`.
 * This matters operationally: alerting on `level >= error` should page someone
 * for a 500, and must NOT page them because a user typed a bad password (401)
 * or requested a missing page (404).
 *
 * @param {number} status
 * @returns {'error' | 'warn' | 'info'}
 */
function levelForStatus(status) {
  if (status >= 500) return 'error';
  if (status >= 400) return 'warn';
  return 'info';
}

/**
 * Health checks run every few seconds from the platform's monitor. Logging them
 * at info level buries real traffic, so they are demoted to debug.
 *
 * @param {string} path
 * @returns {boolean}
 */
function isNoiseEndpoint(path) {
  return path === '/health' || path === '/health/live' || path === '/favicon.ico';
}

/**
 * @type {import('express').RequestHandler}
 */
export function httpLogger(req, res, next) {
  res.on('finish', () => {
    const durationMs = Number(process.hrtime.bigint() - req.startTime) / 1_000_000;

    const level = isNoiseEndpoint(req.path) ? 'debug' : levelForStatus(res.statusCode);

    req.log[level](
      {
        method: req.method,
        // `originalUrl` keeps the full path including the mount prefix and query
        // string; `req.url` is rewritten by routers and would be misleading.
        url: req.originalUrl,
        status: res.statusCode,
        // Rounded to microsecond precision -- enough to compute percentiles
        // without writing 12 meaningless decimal places into every log line.
        durationMs: Math.round(durationMs * 1000) / 1000,
        // `req.ip` respects the trust-proxy setting configured in app.js, so
        // behind a load balancer this is the real client, not the proxy.
        ip: req.ip,
        userAgent: req.get('user-agent'),
        // Populated by the auth middleware in Module 1. Present here so every
        // log line can be attributed to a user from day one.
        userId: req.user?.id,
      },
      'request completed',
    );
  });

  next();
}
