/**
 * Request validation via zod schemas.
 *
 * THE RULE THIS ENFORCES
 * ----------------------
 * Never trust the client. Not the body, not the query string, not the URL
 * params, not the headers. This is not paranoia about attackers alone -- it is
 * also what stops a frontend bug from writing `"undefined"` into a column.
 *
 * WHY MIDDLEWARE RATHER THAN CHECKS INSIDE CONTROLLERS
 * ---------------------------------------------------
 *   1. Invalid requests never reach business logic, so services can assume
 *      well-formed input and stay free of defensive noise.
 *   2. Every endpoint returns the SAME error shape, so the frontend has one
 *      code path for field errors.
 *   3. The schema doubles as documentation of the endpoint's contract.
 *
 * WHY IT REPLACES req.body WITH THE PARSED RESULT
 * ----------------------------------------------
 * zod does more than check -- it COERCES and STRIPS. `z.object({...})` drops
 * unknown keys by default, which is a security property: a client cannot smuggle
 * `{ role: 'admin' }` into a profile update and have it reach an UPDATE
 * statement. That is mass assignment, and stripping is how we prevent it.
 * Downstream code must therefore read the sanitised value, never the raw one.
 */
import { ZodError } from 'zod';

import { ApiError } from '../utils/ApiError.js';

/**
 * Flattens a ZodError into a flat, client-friendly list.
 *
 * zod's native shape is nested and awkward for a UI to consume. A flat array of
 * `{ field, message }` maps directly onto form fields, including nested paths
 * like `members.0.email`.
 *
 * @param {ZodError} error
 * @returns {Array<{field: string|null, message: string}>}
 */
function formatZodIssues(error) {
  return error.issues.map((issue) => ({
    // `path` is an array of keys and indices. Joining with '.' produces the
    // dotted path a form library expects. An empty path means the error is on
    // the object as a whole (e.g. a failed cross-field refinement).
    field: issue.path.length > 0 ? issue.path.join('.') : null,
    message: issue.message,
  }));
}

/**
 * Builds a validation middleware for one or more request parts.
 *
 * @example
 * router.post('/', validate({ body: createTaskSchema }), controller.create);
 * router.get('/:id', validate({ params: idParamSchema, query: listQuerySchema }), controller.get);
 *
 * @param {{body?: import('zod').ZodTypeAny, query?: import('zod').ZodTypeAny, params?: import('zod').ZodTypeAny}} schemas
 * @returns {import('express').RequestHandler}
 */
export function validate(schemas) {
  return (req, _res, next) => {
    const issues = [];

    for (const part of ['params', 'query', 'body']) {
      const schema = schemas[part];
      if (!schema) continue;

      const result = schema.safeParse(req[part]);

      if (result.success) {
        // Express 5 makes `req.query` a lazy GETTER on the prototype, so a plain
        // assignment throws "Cannot set property query". Redefining the own
        // property is the supported way to replace it -- this is a real Express
        // 4 -> 5 breaking change that silently breaks most validation middleware
        // copied from tutorials.
        Object.defineProperty(req, part, {
          value: result.data,
          writable: true,
          enumerable: true,
          configurable: true,
        });
      } else {
        // Collect issues from EVERY part before failing, so a request with a bad
        // param and a bad body reports both. Failing on the first would make the
        // client fix errors one round trip at a time.
        issues.push(
          ...formatZodIssues(result.error).map((issue) => ({
            ...issue,
            // Prefix non-body parts so `id` in params is distinguishable from
            // `id` in the body.
            field:
              part === 'body' ? issue.field : `${part}.${issue.field ?? ''}`.replace(/\.$/, ''),
          })),
        );
      }
    }

    if (issues.length > 0) {
      return next(ApiError.validation('Request validation failed', issues));
    }

    return next();
  };
}

/**
 * Converts a ZodError thrown outside this middleware into an ApiError.
 *
 * Services sometimes parse data themselves -- a webhook payload, a config file,
 * a value read back from the database. Exported so the central error handler can
 * treat those uniformly.
 *
 * @param {unknown} error
 * @returns {Error} An ApiError if the input was a ZodError, otherwise unchanged.
 */
export function translateZodError(error) {
  if (error instanceof ZodError) {
    return ApiError.validation('Validation failed', formatZodIssues(error));
  }
  return error;
}
