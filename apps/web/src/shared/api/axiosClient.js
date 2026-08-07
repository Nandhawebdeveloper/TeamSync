import axios from 'axios';

/**
 * The single HTTP client for the whole app.
 *
 * Every request goes through here so that authentication, error normalisation,
 * and the response envelope are handled in ONE place. Components that call
 * `axios` directly bypass all of it, which is why nothing else should import
 * axios.
 */

/**
 * The access token lives in a module-scoped variable -- IN MEMORY, NOT localStorage.
 *
 * THIS IS THE MOST IMPORTANT SECURITY DECISION IN THE FRONTEND.
 *
 * Any JavaScript on the page can read localStorage. That includes a compromised
 * npm dependency, an injected analytics script, or a stored-XSS payload in a task
 * comment. A token in localStorage is therefore exfiltratable by any successful
 * XSS, and it persists across tabs and restarts, so the attacker gets a
 * long-lived credential.
 *
 * A module-scoped variable is not readable cross-origin and disappears on
 * refresh. The trade-off is that a page reload loses it -- which is exactly what
 * the refresh token solves: it lives in an httpOnly cookie that JavaScript cannot
 * read at all, and on startup we exchange it for a fresh access token.
 *
 * So: short-lived access token in memory, long-lived refresh token in an httpOnly
 * cookie. Neither is reachable by injected script.
 */
let accessToken = null;

/**
 * @param {string|null} token
 */
export function setAccessToken(token) {
  accessToken = token;
}

/** @returns {string|null} */
export function getAccessToken() {
  return accessToken;
}

/**
 * Called when refreshing fails and the session is unrecoverable.
 * Module 1 registers a handler that clears auth state and redirects to login.
 * @type {(() => void) | null}
 */
let onSessionExpired = null;

/**
 * @param {() => void} handler
 */
export function setSessionExpiredHandler(handler) {
  onSessionExpired = handler;
}

export const apiClient = axios.create({
  /**
   * In development this is '/api/v1' and Vite proxies it to localhost:4000, so
   * the browser sees same-origin requests and CORS never applies. In production
   * VITE_API_URL points at the deployed API.
   */
  baseURL: import.meta.env.VITE_API_URL ?? '/api/v1',

  /**
   * Sends the httpOnly refresh cookie. Without this axios omits cookies on
   * cross-origin requests entirely, and the refresh flow silently never works in
   * production while appearing fine behind the dev proxy.
   */
  withCredentials: true,

  timeout: 20_000,

  headers: {
    'Content-Type': 'application/json',
  },
});

// ---------------------------------------------------------------------------
// Request interceptor
// ---------------------------------------------------------------------------
apiClient.interceptors.request.use((config) => {
  if (accessToken) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }
  return config;
});

// ---------------------------------------------------------------------------
// Response interceptor
// ---------------------------------------------------------------------------

/**
 * A normalised error shape, so every component handles failures identically
 * regardless of whether the server replied, the network dropped, or the request
 * timed out.
 *
 * @typedef {object} NormalisedApiError
 * @property {number|null} status
 * @property {string} code
 * @property {string} message
 * @property {Array<{field: string|null, message: string}>} details
 * @property {string|null} requestId
 */

/**
 * Converts any axios failure into NormalisedApiError.
 *
 * Without this, every call site has to check `error.response?.data?.error?.message`
 * and then fall back for the case where there is no response at all. That
 * defensive chain gets written slightly differently in every component.
 *
 * @param {import('axios').AxiosError} error
 * @returns {NormalisedApiError}
 */
function normaliseError(error) {
  // The server responded with a 4xx/5xx.
  if (error.response) {
    const payload = error.response.data;

    return {
      status: error.response.status,
      code: payload?.error?.code ?? 'UNKNOWN_ERROR',
      message: payload?.error?.message ?? 'Something went wrong. Please try again.',
      details: payload?.error?.details ?? [],
      // Surfaced so a support form can include it and we can find the exact
      // server-side log line for this failure.
      requestId: payload?.requestId ?? error.response.headers?.['x-request-id'] ?? null,
    };
  }

  // The request was sent but nothing came back: offline, DNS failure, CORS
  // rejection, or a timeout.
  if (error.request) {
    const isTimeout = error.code === 'ECONNABORTED';

    return {
      status: null,
      code: isTimeout ? 'TIMEOUT' : 'NETWORK_ERROR',
      message: isTimeout
        ? 'The request took too long. Please try again.'
        : 'Could not reach the server. Check your connection.',
      details: [],
      requestId: null,
    };
  }

  // The request was never sent -- a bug in how we built it.
  return {
    status: null,
    code: 'REQUEST_SETUP_ERROR',
    message: error.message ?? 'Failed to send request',
    details: [],
    requestId: null,
  };
}

apiClient.interceptors.response.use(
  /**
   * Unwraps the `{ success, data, meta }` envelope.
   *
   * Components receive the payload directly instead of writing
   * `response.data.data` everywhere -- an expression that is easy to get wrong and
   * impossible to read. `meta` is attached alongside for paginated endpoints.
   */
  (response) => {
    const body = response.data;

    // Health endpoints and any future non-enveloped response pass through
    // untouched rather than being mangled into `undefined`.
    if (body && typeof body === 'object' && 'success' in body) {
      return { data: body.data, meta: body.meta, response };
    }

    return { data: body, meta: undefined, response };
  },

  async (error) => {
    const normalised = normaliseError(error);

    /**
     * A 401 means the access token expired.
     *
     * Module 1 implements the full flow here: call /auth/refresh, retry the
     * original request with the new token, and queue any other requests that
     * fail concurrently so a page issuing five parallel calls triggers ONE
     * refresh rather than five competing ones (which would race each other
     * through refresh-token rotation and invalidate the family).
     *
     * For now we surface the session-expired signal, which is all the shell needs.
     */
    if (normalised.status === 401 && onSessionExpired) {
      onSessionExpired();
    }

    // Reject with the normalised object, not the raw AxiosError. Call sites then
    // always receive the same shape.
    return Promise.reject(normalised);
  },
);

export default apiClient;
