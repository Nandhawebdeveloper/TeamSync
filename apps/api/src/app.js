/**
 * Express application assembly.
 *
 * WHY app.js IS SEPARATE FROM server.js
 * -------------------------------------
 * This module builds the app and exports it WITHOUT calling `listen()`. That one
 * decision buys two things:
 *
 *   1. TESTABILITY. Supertest can drive the app in-process with no open port, so
 *      tests run in parallel without fighting over port 4000.
 *   2. The Socket.IO gateway in Module 6 needs to attach to the same HTTP server
 *      the app runs on. Keeping the listen call in one place makes that clean.
 *
 * MIDDLEWARE ORDER IS BEHAVIOUR, NOT STYLE
 * ----------------------------------------
 * Express runs middleware in registration order, and several of these are only
 * correct in the position they occupy. The order below is annotated because
 * moving any of them causes a real bug rather than an aesthetic complaint.
 */
import compression from 'compression';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';

import { env } from './config/env.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { httpLogger } from './middleware/httpLogger.js';
import { globalRateLimit } from './middleware/rateLimit.js';
import { requestContext } from './middleware/requestContext.js';
import healthRoutes from './modules/health/health.routes.js';
import apiV1Routes from './routes/index.js';

const app = express();

// ---------------------------------------------------------------------------
// 0. Proxy trust -- must be set before anything reads req.ip
// ---------------------------------------------------------------------------
// Render, Railway, and Vercel terminate TLS and forward the real client address
// in X-Forwarded-For. Express ignores that header unless told how many proxies to
// trust, so without this every request appears to originate from the proxy and
// rate limiting degrades into one shared bucket for the entire internet.
//
// The value is a COUNT, not `true`. Trusting all proxies lets any client spoof
// X-Forwarded-For and evade rate limits by rotating fake addresses.
app.set('trust proxy', env.server.trustProxy);

// Removes the `X-Powered-By: Express` header. Minor, but it is free
// reconnaissance -- it tells an attacker which CVE list to consult.
app.disable('x-powered-by');

// ---------------------------------------------------------------------------
// 1. Request context -- FIRST, so every later middleware can log with an id
// ---------------------------------------------------------------------------
app.use(requestContext);

// ---------------------------------------------------------------------------
// 2. Security headers
// ---------------------------------------------------------------------------
// Helmet sets a dozen headers whose absence is what security scanners flag:
//   - Strict-Transport-Security: refuse plain HTTP on future visits
//   - X-Content-Type-Options: nosniff -- stops a browser guessing that our JSON
//     is really HTML and executing it (a real XSS vector for APIs)
//   - X-Frame-Options: SAMEORIGIN -- clickjacking (helmet's default; the CSP
//     frame-ancestors directive above is the modern equivalent)
//   - Referrer-Policy: do not leak our URLs to third parties
app.use(
  helmet({
    // A JSON API serves no HTML, so a Content-Security-Policy has nothing to
    // constrain. It stays enabled anyway: if we ever return an error page or
    // serve an uploaded SVG, `default-src 'self'` is the difference between a
    // contained mistake and stored XSS.
    contentSecurityPolicy: true,

    // Module 9 serves uploaded files that the frontend on a DIFFERENT origin must
    // display. Helmet's default `same-origin` would block those images, so this
    // will need revisiting then -- noted here rather than debugged later.
    crossOriginResourcePolicy: { policy: 'same-origin' },
  }),
);

// ---------------------------------------------------------------------------
// 3. CORS -- before routes, so preflight OPTIONS is answered
// ---------------------------------------------------------------------------
app.use(
  cors({
    /**
     * Explicit allowlist, checked per request.
     *
     * `origin: '*'` is forbidden here: the wildcard cannot be combined with
     * credentials, and since Module 1 sends the refresh token in an httpOnly
     * cookie, we need credentials. A wildcard plus cookies would let any website
     * make authenticated requests as a logged-in user.
     */
    origin(origin, callback) {
      // No Origin header means the request is not from a browser page -- curl,
      // a mobile app, a server-to-server call, or same-origin. There is no
      // cross-origin risk to police, so allow it.
      if (!origin) return callback(null, true);

      if (env.server.corsOrigins.includes(origin)) return callback(null, true);

      // Deny by not allowing, rather than by throwing. Throwing would surface as
      // a 500; the browser only needs the CORS headers to be absent.
      return callback(null, false);
    },

    // Lets the browser attach the refresh cookie.
    credentials: true,

    // Exposed so the frontend can read the correlation id off a failed response
    // and include it in an error report. Response headers are hidden from JS
    // cross-origin unless explicitly listed.
    exposedHeaders: ['X-Request-Id'],

    // Cache preflight for 24h so the browser stops re-asking before every
    // mutation. Measurably fewer round trips on a chatty SPA.
    maxAge: 86_400,
  }),
);

// ---------------------------------------------------------------------------
// 4. Body parsing -- with a hard size limit
// ---------------------------------------------------------------------------
// Without a limit, one request with a huge body exhausts process memory. The
// limit is configurable because file uploads (Module 9) use multipart and are
// bounded separately.
//
// Note there is NO express.urlencoded(): this API accepts JSON only. Every parser
// you mount is attack surface you have to reason about, so we do not mount one we
// do not use.
app.use(express.json({ limit: env.server.bodyLimit }));

// ---------------------------------------------------------------------------
// 5. Compression
// ---------------------------------------------------------------------------
// gzip on JSON responses typically cuts payload by 70-80%, which matters most on
// mobile networks. Mounted AFTER body parsing (it only touches responses) and
// BEFORE routes (it must wrap res.write).
app.use(compression());

// ---------------------------------------------------------------------------
// 6. Access logging -- after context, before routes
// ---------------------------------------------------------------------------
app.use(httpLogger);

// ---------------------------------------------------------------------------
// 7. Health checks -- BEFORE rate limiting
// ---------------------------------------------------------------------------
// Deliberately mounted ahead of the limiter and outside /api/v1. If a traffic
// spike exhausted the rate limit and health checks were behind it, the platform
// would see 429s, conclude every instance is unhealthy, and pull them all out of
// rotation -- turning a load spike into a total outage.
app.use('/health', healthRoutes);

// ---------------------------------------------------------------------------
// 8. Rate limiting -- guards everything below
// ---------------------------------------------------------------------------
app.use(globalRateLimit);

// ---------------------------------------------------------------------------
// 9. Application routes
// ---------------------------------------------------------------------------
app.use('/api/v1', apiV1Routes);

// ---------------------------------------------------------------------------
// 10. 404 -- after all real routes, so reaching it means nothing matched
// ---------------------------------------------------------------------------
app.use(notFoundHandler);

// ---------------------------------------------------------------------------
// 11. Error handler -- ABSOLUTELY LAST
// ---------------------------------------------------------------------------
// Express only routes an error to middleware registered AFTER the code that
// threw. Mounting this earlier is the classic mistake: errors then fall through
// to Express's default handler, which returns an HTML stack trace.
app.use(errorHandler);

export default app;
