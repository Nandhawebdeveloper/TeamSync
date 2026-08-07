/**
 * Health controllers.
 *
 * Controllers do exactly three things in this codebase: read from the request,
 * call a service, shape the response. No business logic, no SQL. That boundary is
 * what makes services reusable from the Socket.IO layer and the Python worker
 * without dragging Express along.
 */
import { getHealth, getLiveness, getReadiness } from './health.service.js';

/**
 * GET /health -- full diagnostic view.
 *
 * Returns 503 when degraded, not 200 with a body saying "degraded". Monitoring
 * systems and load balancers route on the STATUS CODE; a 200 means healthy no
 * matter what the body claims, so a broken instance would keep receiving traffic.
 *
 * @type {import('express').RequestHandler}
 */
export async function healthCheck(_req, res) {
  const health = await getHealth();
  const status = health.status === 'ok' ? 200 : 503;

  // Not wrapped in the standard success envelope on purpose. Health endpoints are
  // consumed by infrastructure -- Render, Railway, uptime monitors -- that expects
  // a flat, predictable document, not our application's response contract.
  res.status(status).json(health);
}

/**
 * GET /health/live -- liveness probe. Fails only if the process is broken.
 *
 * @type {import('express').RequestHandler}
 */
export function livenessCheck(_req, res) {
  res.status(200).json(getLiveness());
}

/**
 * GET /health/ready -- readiness probe. Fails when a dependency is unreachable.
 *
 * @type {import('express').RequestHandler}
 */
export async function readinessCheck(_req, res) {
  const readiness = await getReadiness();
  res.status(readiness.status === 'ok' ? 200 : 503).json(readiness);
}
