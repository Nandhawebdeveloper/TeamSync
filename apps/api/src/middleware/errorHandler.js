/**
 * The single exit point for every failure in the API.
 *
 * WHY CENTRALISE
 * --------------
 * The alternative is a try/catch in every controller, each formatting its own
 * response. That produces inconsistent error shapes, duplicated logging, and
 * eventually one handler that forgets to hide a stack trace. One funnel means
 * one place to get the security-sensitive part right.
 *
 * EXPRESS 5 MAKES THIS WORK WITHOUT A WRAPPER
 * ------------------------------------------
 * In Express 4, a rejected promise inside an async handler was NEVER passed to
 * error middleware -- the request just hung until it timed out. That is why every
 * Express 4 tutorial defines an `asyncHandler` wrapper.
 *
 * Express 5 awaits handler return values and forwards rejections to `next()`
 * automatically. So we do not need that wrapper, and this project deliberately
 * does not have one. `async (req, res) => { throw ... }` reaches this handler.
 */
import { ZodError } from 'zod';

import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { translateDbError } from '../utils/dbErrors.js';
import { translateZodError } from './validate.js';

/**
 * Catch-all for unmatched routes.
 *
 * Mounted AFTER every real route, so reaching it means nothing matched. It
 * converts a miss into a normal 404 ApiError rather than letting Express emit its
 * default HTML page -- which would break a JSON client and leak the fact that we
 * are an Express app.
 *
 * @type {import('express').RequestHandler}
 */
export function notFoundHandler(req, _res, next) {
  next(
    new ApiError(404, `Cannot ${req.method} ${req.path}`, {
      code: 'ROUTE_NOT_FOUND',
    }),
  );
}

/**
 * Normalises anything thrown anywhere into an ApiError.
 *
 * Order matters. Each translator recognises only its own error type and returns
 * the input untouched otherwise, so they can be chained safely.
 *
 * @param {unknown} error
 * @returns {ApiError}
 */
function normaliseError(error) {
  if (error instanceof ApiError) return error;

  // Validation performed outside the validate() middleware.
  if (error instanceof ZodError) return translateZodError(error);

  // Constraint violations become 409/422 instead of 500. See utils/dbErrors.js
  // -- these are our last line of validation under concurrency, not just noise.
  const dbTranslated = translateDbError(error);
  if (dbTranslated instanceof ApiError) return dbTranslated;

  // A malformed JSON body. express.json() throws a SyntaxError with `body`
  // attached; without this it would surface as an opaque 500.
  if (error instanceof SyntaxError && 'body' in error) {
    return ApiError.badRequest('Request body is not valid JSON', { cause: error });
  }

  // Payload larger than BODY_LIMIT. 413 is the correct status and tells the
  // client the request itself was the problem.
  if (error?.type === 'entity.too.large') {
    return new ApiError(413, 'Request body is too large', {
      code: 'PAYLOAD_TOO_LARGE',
      cause: error,
    });
  }

  // The database is unreachable. 503 rather than 500, because it signals
  // "retry later" to clients and load balancers, and nothing about the request
  // was wrong.
  if (
    ['ECONNREFUSED', 'ETIMEDOUT', 'PROTOCOL_CONNECTION_LOST', 'ENOTFOUND'].includes(error?.code)
  ) {
    return ApiError.serviceUnavailable('Database is temporarily unavailable', { cause: error });
  }

  // Anything left is a programmer error. Wrap it in a 500 whose message is
  // deliberately generic; the real one goes only to the logs.
  const wrapped = ApiError.internal('An unexpected error occurred', { cause: error });
  wrapped.isOperational = false;
  return wrapped;
}

/**
 * The Express error-handling middleware.
 *
 * The FOUR-parameter signature is mandatory. Express identifies error middleware
 * by `fn.length === 4`; dropping the unused `next` silently turns this into
 * ordinary middleware that never runs on errors. Hence `_next`, which our ESLint
 * config permits via its leading underscore.
 *
 * @type {import('express').ErrorRequestHandler}
 */
export function errorHandler(error, req, res, _next) {
  const apiError = normaliseError(error);

  // --- Logging ------------------------------------------------------------
  // Programmer errors and 5xx get the full stack at `error` level. Expected 4xx
  // get one `warn` line with no stack, because a wrong password is not an
  // incident and stack traces for it would drown the real signal.
  const isServerFault = apiError.statusCode >= 500;

  const logPayload = {
    // pino's standard `err` serialiser expands message, stack, and `cause`.
    err: isServerFault ? (apiError.cause ?? apiError) : undefined,
    statusCode: apiError.statusCode,
    code: apiError.code,
    method: req.method,
    url: req.originalUrl,
    isOperational: apiError.isOperational,
  };

  // `req.log` is missing only if the failure happened before requestContext ran.
  const log = req.log ?? console;

  if (isServerFault) {
    log.error(logPayload, apiError.message);
  } else {
    log.warn(logPayload, apiError.message);
  }

  // --- Response -----------------------------------------------------------
  // Headers already sent means the response was streaming when it failed. We
  // cannot change the status now, so destroy the socket rather than emit a
  // corrupt body -- and let Express finish its own default handling.
  if (res.headersSent) {
    return res.destroy();
  }

  const body = {
    success: false,
    error: {
      code: apiError.code,
      // SECURITY: for 5xx we send a fixed generic message rather than
      // `apiError.message`. An unexpected error's message can contain a SQL
      // fragment, an absolute file path, or an internal hostname -- all useful
      // reconnaissance. Operational 4xx messages are written by us and safe.
      message:
        isServerFault && !apiError.isOperational ? 'Internal server error' : apiError.message,
    },
    // Echoed so a user can quote it in a bug report and we can find the exact
    // log line.
    requestId: req.id,
  };

  if (apiError.details !== undefined) {
    body.error.details = apiError.details;
  }

  // Stack traces ONLY outside production, and only for server faults. This is
  // the single most common accidental information disclosure in Node APIs.
  if (!env.isProduction && isServerFault) {
    body.error.stack = (apiError.cause ?? apiError).stack;
  }

  return res.status(apiError.statusCode).json(body);
}
