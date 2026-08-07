/**
 * The response envelope.
 *
 * WHY AN ENVELOPE AT ALL
 * ----------------------
 * Returning a bare array or object works until you need to add pagination
 * metadata, at which point the shape changes and every existing client breaks.
 * An envelope reserves that space up front:
 *
 *   { "success": true, "data": <payload>, "meta": { ... } }
 *
 * Errors use the same outer shape with `error` in place of `data`, so a client
 * can branch on ONE field (`success`) rather than guessing from HTTP status
 * whether the body is a payload or a problem.
 *
 * The counter-argument is real: REST purists point out that HTTP already has a
 * status line and this duplicates it. We accept the redundancy because it makes
 * frontend code uniform -- every response is unwrapped the same way in one axios
 * interceptor, which is exactly what we do in the web app.
 */

/**
 * Sends a success response.
 *
 * @param {import('express').Response} res
 * @param {unknown} data Payload.
 * @param {object} [options]
 * @param {number} [options.status=200]
 * @param {object} [options.meta] Pagination, counts, timing.
 */
export function sendSuccess(res, data, { status = 200, meta } = {}) {
  const body = { success: true, data };

  // Omitted entirely when absent, rather than sent as `"meta": null`. Clients
  // then use `if (body.meta)` instead of `if (body.meta !== null)`, and the
  // payload stays smaller.
  if (meta !== undefined) body.meta = meta;

  return res.status(status).json(body);
}

/**
 * Sends a 201 with a Location header.
 *
 * The header is part of the HTTP contract for creation and is routinely
 * forgotten. It tells the client where the new resource lives without making it
 * reconstruct the URL from an id.
 *
 * @param {import('express').Response} res
 * @param {unknown} data
 * @param {string} [location] Canonical URL of the created resource.
 */
export function sendCreated(res, data, location) {
  if (location) res.location(location);
  return sendSuccess(res, data, { status: 201 });
}

/**
 * Sends 204 No Content, for deletes and other write-only operations.
 *
 * A 204 body is forbidden by the HTTP specification, so there is deliberately no
 * envelope here.
 *
 * @param {import('express').Response} res
 */
export function sendNoContent(res) {
  return res.status(204).end();
}

/**
 * Builds pagination metadata for a keyset (cursor) paginated list.
 *
 * Keyset pagination is our default for feeds -- messages, activities,
 * notifications. See docs/database.md for why OFFSET is unsuitable there:
 * cost grows with depth, and concurrent inserts shift every subsequent page.
 *
 * `hasMore` is derived by fetching LIMIT+1 rows and checking whether the extra
 * one materialised. That avoids a second COUNT query, which on a large table
 * would cost more than the page itself.
 *
 * @param {Array<{id: string|number}>} items Rows for this page (already trimmed to limit).
 * @param {number} limit Requested page size.
 * @param {boolean} hasMore Whether a further page exists.
 * @returns {{limit: number, hasMore: boolean, nextCursor: string|null}}
 */
export function keysetMeta(items, limit, hasMore) {
  return {
    limit,
    hasMore,
    // The cursor is the last item's id -- opaque to the client, which must only
    // echo it back rather than construct one.
    nextCursor: hasMore && items.length > 0 ? String(items[items.length - 1].id) : null,
  };
}

/**
 * Builds pagination metadata for an offset paginated list.
 *
 * Offset pagination is correct for a bounded, sortable, jump-to-page listing --
 * a project table where the user clicks "page 7". It is wrong for an infinite
 * feed. Both exist here because both cases exist in the product.
 *
 * @param {number} page 1-based page number.
 * @param {number} limit Page size.
 * @param {number} total Total matching rows.
 */
export function offsetMeta(page, limit, total) {
  const totalPages = limit > 0 ? Math.ceil(total / limit) : 0;

  return {
    page,
    limit,
    total,
    totalPages,
    hasMore: page < totalPages,
  };
}
