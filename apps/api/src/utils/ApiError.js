/**
 * ApiError :: an error the client is allowed to see.
 *
 * THE DISTINCTION THAT MAKES THIS USEFUL
 * --------------------------------------
 * There are exactly two kinds of failure in a web service:
 *
 *   OPERATIONAL  -- expected, caused by input or state. "Email already taken",
 *                   "task not found", "you are not an admin". The client should
 *                   be told precisely what went wrong so it can fix it.
 *
 *   PROGRAMMER   -- a bug. A typo'd property, a null dereference, a failed
 *                   assumption. The client must be told NOTHING beyond "500",
 *                   because the message may contain a table name, a file path,
 *                   or a fragment of a query -- reconnaissance for an attacker.
 *
 * `isOperational` is how the error handler tells them apart. Any error that is
 * not an ApiError is treated as a bug: logged with its full stack, reported to
 * the client as a generic 500.
 *
 * Getting this wrong in either direction is bad. Leaking stack traces is an
 * information disclosure vulnerability; swallowing real errors behind
 * "something went wrong" makes the API unusable.
 */
export class ApiError extends Error {
  /**
   * @param {number} statusCode HTTP status.
   * @param {string} message Safe to show a user.
   * @param {object} [options]
   * @param {string} [options.code] Stable machine-readable code for clients to branch on.
   * @param {unknown} [options.details] Field-level detail, e.g. validation issues.
   * @param {Error}  [options.cause] The underlying error, for logs only.
   */
  constructor(statusCode, message, { code, details, cause } = {}) {
    super(message);

    this.name = 'ApiError';
    this.statusCode = statusCode;

    // A stable string code matters more than it looks. Clients must not have to
    // match on `message` -- copy editing the message would then break them --
    // and HTTP status alone is too coarse to distinguish "email taken" from
    // "slug taken", which are both 409.
    this.code = code ?? defaultCodeForStatus(statusCode);

    this.details = details;
    this.isOperational = true;

    // Preserves the original error for logging without exposing it. Standard
    // since ES2022 and understood by pino's error serialiser.
    if (cause) this.cause = cause;

    // Omits this constructor from the stack, so the trace starts at the line
    // that actually threw.
    Error.captureStackTrace?.(this, ApiError);
  }

  // --- Named constructors -------------------------------------------------
  // These exist so call sites read as intent (`ApiError.notFound('Task')`)
  // rather than as protocol trivia (`new ApiError(404, ...)`), and so status
  // codes are chosen in ONE place instead of being guessed per route.

  /** 400 -- malformed request the client can correct. */
  static badRequest(message = 'Bad request', options) {
    return new ApiError(400, message, { code: 'BAD_REQUEST', ...options });
  }

  /** 401 -- not authenticated. Who are you? */
  static unauthorized(message = 'Authentication required', options) {
    return new ApiError(401, message, { code: 'UNAUTHORIZED', ...options });
  }

  /**
   * 403 -- authenticated but not permitted. We know who you are; you may not
   * do this. Confusing 401 and 403 is the single most common status-code error:
   * a 401 tells the client to re-authenticate, which is useless advice when the
   * real problem is insufficient role.
   */
  static forbidden(message = 'You do not have permission to perform this action', options) {
    return new ApiError(403, message, { code: 'FORBIDDEN', ...options });
  }

  /** 404 -- no such resource, or you are not allowed to know it exists. */
  static notFound(resource = 'Resource', options) {
    return new ApiError(404, `${resource} not found`, { code: 'NOT_FOUND', ...options });
  }

  /** 409 -- collides with existing state. Duplicate email, taken slug. */
  static conflict(message = 'Resource already exists', options) {
    return new ApiError(409, message, { code: 'CONFLICT', ...options });
  }

  /**
   * 422 -- well-formed but semantically invalid. Used for validation failures.
   *
   * 400 vs 422: 400 means "I could not parse this". 422 means "I parsed it and
   * the values are wrong". Separating them lets a client distinguish a bug in
   * its own request construction from a user filling in a bad email.
   */
  static validation(message = 'Validation failed', details) {
    return new ApiError(422, message, { code: 'VALIDATION_ERROR', details });
  }

  /** 429 -- rate limited. */
  static tooManyRequests(message = 'Too many requests, please slow down', options) {
    return new ApiError(429, message, { code: 'RATE_LIMITED', ...options });
  }

  /** 500 -- deliberate internal error, still marked operational. */
  static internal(message = 'Internal server error', options) {
    return new ApiError(500, message, { code: 'INTERNAL_ERROR', ...options });
  }

  /** 503 -- a dependency is down. Signals "retry later", unlike 500. */
  static serviceUnavailable(message = 'Service temporarily unavailable', options) {
    return new ApiError(503, message, { code: 'SERVICE_UNAVAILABLE', ...options });
  }
}

/**
 * Fallback code when a caller supplies a bare status.
 *
 * @param {number} statusCode
 * @returns {string}
 */
function defaultCodeForStatus(statusCode) {
  const codes = {
    400: 'BAD_REQUEST',
    401: 'UNAUTHORIZED',
    403: 'FORBIDDEN',
    404: 'NOT_FOUND',
    409: 'CONFLICT',
    422: 'VALIDATION_ERROR',
    429: 'RATE_LIMITED',
    500: 'INTERNAL_ERROR',
    503: 'SERVICE_UNAVAILABLE',
  };

  return codes[statusCode] ?? (statusCode >= 500 ? 'INTERNAL_ERROR' : 'ERROR');
}
