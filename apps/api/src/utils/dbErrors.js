/**
 * Translates MariaDB driver errors into ApiErrors.
 *
 * WHY THIS EXISTS
 * ---------------
 * Without translation, a duplicate email surfaces to the client as a 500 with
 * "ER_DUP_ENTRY: Duplicate entry 'a@b.com' for key 'uq_users_email'". Three
 * things are wrong with that: the status is a lie (the client's request was
 * invalid, not our server broken), it leaks the schema, and the frontend has no
 * stable field to branch on.
 *
 * Constraint violations are also not merely errors to hide -- they are our
 * LAST LINE of validation. The service layer checks for a duplicate email
 * before inserting, but between that check and the insert another request can
 * insert the same address. The unique index catches the race; this module turns
 * it into the same 409 the pre-check would have produced. That is how you get
 * correctness under concurrency without locking the whole table.
 *
 * MATCH ON `errno`, NEVER ON `code`
 * ---------------------------------
 * This is not a stylistic preference. mysql2 ships a MySQL-oriented lookup
 * table, so MariaDB's errno 4025 (ER_CONSTRAINT_FAILED, a CHECK violation)
 * is reported with MySQL's unrelated name for that number,
 * `ER_INNODB_AUTOEXTEND_SIZE_OUT_OF_RANGE`. Verified against MariaDB 10.4.32
 * during Module 0. The numeric `errno` is stable across both engines; the
 * string `code` is not.
 */
import { ApiError } from './ApiError.js';

/**
 * MariaDB / MySQL error numbers we handle deliberately.
 * @see https://mariadb.com/kb/en/mariadb-error-codes/
 */
export const DB_ERRNO = Object.freeze({
  DUP_ENTRY: 1062, // Unique index violated
  NO_REFERENCED_ROW: 1452, // FK points at a row that does not exist
  ROW_IS_REFERENCED: 1451, // Cannot delete: another row still references this one
  DATA_TOO_LONG: 1406, // Value exceeds column length (strict mode)
  BAD_NULL: 1048, // NOT NULL column received NULL
  OUT_OF_RANGE: 1264, // Numeric value outside column range
  LOCK_DEADLOCK: 1213, // Deadlock detected; transaction rolled back
  LOCK_WAIT_TIMEOUT: 1205, // Waited too long for a row lock
  CHECK_CONSTRAINT_MARIADB: 4025, // MariaDB CHECK violation
  CHECK_CONSTRAINT_MYSQL: 3819, // MySQL 8 CHECK violation (kept for portability)
});

/**
 * Maps an index or constraint name to a human message.
 *
 * The database reports which constraint failed; only the application knows what
 * that means to a user. Centralising the mapping keeps the wording consistent
 * wherever the violation is triggered from.
 *
 * Keys are the constraint names from 001_initial_schema.sql.
 */
const CONSTRAINT_MESSAGES = Object.freeze({
  // --- Unique indexes ---
  uq_users_email: { field: 'email', message: 'That email address is already registered' },
  uq_workspaces_slug: { field: 'slug', message: 'That workspace URL is already taken' },
  uq_projects_workspace_key: {
    field: 'projectKey',
    message: 'That project key is already used in this workspace',
  },
  uq_labels_workspace_name: { field: 'name', message: 'A label with that name already exists' },
  uq_skills_name: { field: 'name', message: 'That skill already exists' },
  uq_board_columns_project_name: {
    field: 'name',
    message: 'A column with that name already exists on this board',
  },
  uq_tasks_project_number: { field: 'taskNumber', message: 'That task number is already in use' },
  uq_conversations_dm_key: {
    field: null,
    message: 'A direct conversation with this person already exists',
  },
  PRIMARY: { field: null, message: 'That record already exists' },

  // --- CHECK constraints ---
  chk_labels_color_hex: { field: 'color', message: 'Colour must be a hex value like #6366F1' },
  chk_projects_date_order: {
    field: 'endDate',
    message: 'End date must be on or after the start date',
  },
  chk_files_size_positive: { field: 'size', message: 'File must not be empty' },
  chk_conversations_dm_key: { field: null, message: 'Invalid conversation configuration' },
  chk_conversations_project_ref: {
    field: 'projectId',
    message: 'A project conversation must reference a project',
  },
  chk_activities_metadata_json: { field: 'metadata', message: 'Metadata must be valid JSON' },
});

/**
 * Extracts the constraint or index name from a driver error message.
 *
 * MariaDB does not expose it as a structured field, so parsing the message is
 * the only option. Both known formats are handled, and an unmatched message
 * simply yields null and falls back to a generic message -- it never throws.
 *
 *   1062: Duplicate entry 'a@b.com' for key 'uq_users_email'
 *   4025: CONSTRAINT `chk_labels_color_hex` failed for `teamsync`.`labels`
 *
 * @param {string} message
 * @returns {string|null}
 */
function extractConstraintName(message = '') {
  const forKey = message.match(/for key '([^']+)'/i);
  if (forKey) {
    // MariaDB may qualify the key as `table.index`; we want the index alone.
    const parts = forKey[1].split('.');
    return parts[parts.length - 1];
  }

  const constraint = message.match(/CONSTRAINT [`'"]?([\w-]+)[`'"]? failed/i);
  if (constraint) return constraint[1];

  return null;
}

/**
 * Extracts the column name from a NOT NULL violation.
 *
 *   1048: Column 'title' cannot be null
 *
 * @param {string} message
 * @returns {string|null}
 */
function extractColumnName(message = '') {
  const match = message.match(/Column '([^']+)'/i);
  return match ? match[1] : null;
}

/**
 * True when the failure is transient and the caller may safely retry.
 *
 * Deadlocks and lock-wait timeouts are NOT bugs -- InnoDB resolves a deadlock by
 * killing one transaction, and the correct response is to run it again. Two
 * users dragging Kanban cards simultaneously can legitimately produce one.
 * Exposed so a retry wrapper (Module 5) can decide without re-parsing errors.
 *
 * @param {unknown} error
 * @returns {boolean}
 */
export function isRetryableDbError(error) {
  return error?.errno === DB_ERRNO.LOCK_DEADLOCK || error?.errno === DB_ERRNO.LOCK_WAIT_TIMEOUT;
}

/**
 * Converts a driver error into an ApiError, or returns it unchanged if it is not
 * a database error we recognise.
 *
 * Returns rather than throws, so callers can decide:
 *   throw translateDbError(error);
 *
 * @param {unknown} error
 * @returns {Error} An ApiError when recognised, otherwise the original error.
 */
export function translateDbError(error) {
  // Not a driver error, or already translated. Pass it through untouched --
  // silently converting unknown errors would hide real bugs.
  if (!error || typeof error.errno !== 'number') return error;

  const constraintName = extractConstraintName(error.message);
  const known = constraintName ? CONSTRAINT_MESSAGES[constraintName] : null;

  switch (error.errno) {
    case DB_ERRNO.DUP_ENTRY: {
      return ApiError.conflict(known?.message ?? 'That record already exists', {
        // `cause` is logged but never serialised to the client, so the raw
        // driver message stays available for debugging without leaking.
        cause: error,
        details: known?.field ? [{ field: known.field, message: known.message }] : undefined,
      });
    }

    case DB_ERRNO.CHECK_CONSTRAINT_MARIADB:
    case DB_ERRNO.CHECK_CONSTRAINT_MYSQL: {
      return ApiError.validation(known?.message ?? 'A value failed a database constraint', [
        { field: known?.field ?? null, message: known?.message ?? 'Invalid value' },
      ]);
    }

    case DB_ERRNO.NO_REFERENCED_ROW: {
      // The client referenced something that does not exist -- for example a
      // task assigned to a deleted user. 422, not 500: their data is wrong.
      return ApiError.validation('A referenced record does not exist', [
        { field: null, message: 'One of the referenced records could not be found' },
      ]);
    }

    case DB_ERRNO.ROW_IS_REFERENCED: {
      // An ON DELETE RESTRICT rule fired. This is the schema deliberately
      // refusing a destructive delete -- surfaced as a 409 with actionable text.
      return ApiError.conflict(
        'This record is still referenced by other data and cannot be deleted',
        { cause: error },
      );
    }

    case DB_ERRNO.DATA_TOO_LONG: {
      const column = extractColumnName(error.message);
      return ApiError.validation('A value is too long', [
        { field: column, message: 'Value exceeds the maximum allowed length' },
      ]);
    }

    case DB_ERRNO.BAD_NULL: {
      const column = extractColumnName(error.message);
      return ApiError.validation('A required value is missing', [
        { field: column, message: 'This field is required' },
      ]);
    }

    case DB_ERRNO.OUT_OF_RANGE: {
      const column = extractColumnName(error.message);
      return ApiError.validation('A numeric value is out of range', [
        { field: column, message: 'Value is outside the allowed range' },
      ]);
    }

    case DB_ERRNO.LOCK_DEADLOCK:
    case DB_ERRNO.LOCK_WAIT_TIMEOUT: {
      // 409 rather than 500: nothing is broken, and the client may retry.
      return new ApiError(409, 'The request conflicted with another change, please retry', {
        code: 'CONCURRENT_MODIFICATION',
        cause: error,
      });
    }

    default:
      // Unrecognised database error. Return it untouched so the error handler
      // treats it as a programmer error: full stack in the logs, generic 500 to
      // the client. Guessing a 4xx here would hide genuine faults.
      return error;
  }
}
