/**
 * Rate limiting.
 *
 * WHAT THIS DEFENDS AGAINST
 * -------------------------
 *   - Credential stuffing: an attacker with a leaked password list trying
 *     thousands of combinations against /auth/login.
 *   - Password-reset and invite email abuse, using us to spam a third party.
 *   - Accidental self-denial-of-service from a frontend bug that retries in a
 *     tight loop.
 *
 * TIERED, NOT UNIFORM
 * -------------------
 * A single global limit is always wrong in one direction: loose enough for
 * normal browsing (hundreds of reads a minute) is far too loose for login. So
 * authentication gets its own much tighter bucket.
 *
 * IN-MEMORY FOR NOW -- A KNOWN LIMITATION
 * --------------------------------------
 * The default store is per-process. Two consequences we accept deliberately
 * during development and must fix before real production traffic:
 *   1. Counters reset on every deploy or restart.
 *   2. With N instances behind a load balancer, the effective limit is N x max,
 *      because each process counts separately.
 * Module 6 introduces Redis and swaps in a shared store, at which point both
 * problems disappear. Recording the limitation here rather than discovering it
 * in production is the point.
 */
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Shared configuration.
 *
 * `standardHeaders: 'draft-7'` emits the IETF `RateLimit` header, letting a
 * well-behaved client back off before being blocked. `legacyHeaders: false`
 * suppresses the older `X-RateLimit-*` set, which merely duplicates it.
 */
const baseOptions = {
  standardHeaders: 'draft-7',
  legacyHeaders: false,

  /**
   * Routed through our error pipeline instead of express-rate-limit's default
   * plain-text body, so a 429 has the same envelope and `code` as every other
   * error and the frontend needs no special case.
   */
  handler: (_req, _res, next) => {
    next(ApiError.tooManyRequests());
  },
};

/**
 * Global limiter for the whole API.
 *
 * @type {import('express').RequestHandler}
 */
export const globalRateLimit = rateLimit({
  ...baseOptions,
  windowMs: env.rateLimit.windowMs,
  limit: env.rateLimit.max,

  /**
   * Authenticated requests are keyed by user id, anonymous ones by IP.
   *
   * This matters because IP is a poor identity. An entire office, school, or
   * mobile carrier can share one NAT address, so an IP-only limit punishes a
   * hundred innocent users for one noisy neighbour. Once we know who someone is,
   * their own id is the fair unit.
   *
   * `ipKeyGenerator` is the library's helper for normalising addresses --
   * notably it collapses IPv6 subnets, because a single client is often handed a
   * whole /64 and could otherwise rotate through billions of distinct addresses
   * to bypass the limit entirely.
   */
  keyGenerator: (req) => (req.user?.id ? `user:${req.user.id}` : ipKeyGenerator(req.ip)),

  /**
   * Skip health checks. The platform polls them every few seconds and would
   * otherwise consume a real user's budget from the same IP.
   */
  skip: (req) => req.path.startsWith('/health'),
});

/**
 * Tight limiter for authentication endpoints. Mounted in Module 1.
 *
 * Deliberately keyed by IP ONLY, never by user id: the whole point is to stop
 * someone guessing their way INTO an account, so keying on the account they
 * claim to be would let them reset the counter by changing the email field.
 *
 * @type {import('express').RequestHandler}
 */
export const authRateLimit = rateLimit({
  ...baseOptions,
  windowMs: env.rateLimit.windowMs,
  limit: env.rateLimit.authMax,
  keyGenerator: (req) => ipKeyGenerator(req.ip),

  /**
   * Successful logins do not consume budget -- only failures do. A user who
   * signs in correctly ten times is not an attacker, but ten failures in a
   * minute is worth blocking.
   */
  skipSuccessfulRequests: true,
});
