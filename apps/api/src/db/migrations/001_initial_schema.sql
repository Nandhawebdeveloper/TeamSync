-- =============================================================================
-- 001_initial_schema
-- =============================================================================
-- The complete TeamSync schema: 25 tables covering identity, tenancy, work
-- tracking, communication, and cross-cutting concerns.
--
-- CONVENTIONS APPLIED THROUGHOUT
-- -----------------------------
-- Primary keys      BIGINT UNSIGNED AUTO_INCREMENT.
--                   InnoDB stores rows physically ordered by primary key, and
--                   every secondary index stores a copy of the PK as its row
--                   pointer. A random UUID PK therefore hurts twice: inserts
--                   land at random positions and split pages instead of
--                   appending, and 16 bytes of UUID is carried in every index
--                   versus 8 for a BIGINT. Sequential integers are enumerable
--                   in URLs, so where that matters we expose a human key
--                   instead (workspaces.slug, and "TS-101" for tasks).
--
-- Timestamps        DATETIME(3), always UTC, never TIMESTAMP.
--                   TIMESTAMP is a 32-bit epoch that overflows in 2038, and it
--                   silently converts to and from the session timezone, which
--                   makes the stored value depend on who wrote it. DATETIME
--                   stores exactly what we give it. Millisecond precision keeps
--                   ordering stable for rapidly-created rows.
--
-- Charset           utf8mb4 / utf8mb4_unicode_ci, declared per table so the
--                   schema is identical regardless of server defaults.
--                   Case-insensitive by design: it makes the unique index on
--                   users.email reject 'A@x.com' when 'a@x.com' exists.
--
-- Foreign keys      Every relationship is enforced by the database, with a
--                   deliberately chosen ON DELETE action per row (see each
--                   table). Application-only integrity always loses eventually --
--                   to a bug, a background job, or a manual UPDATE at 2am.
--
-- ENUM vs lookup    Small CLOSED sets that the application branches on are
-- table             ENUMs (role, priority, status). They cost no join and the
--                   database rejects a typo. Sets that USERS extend are rows
--                   (board_columns, labels, skills). The dividing line is
--                   whether adding a value requires a code change: if yes, ENUM.
-- =============================================================================


-- #############################################################################
-- SECTION 1 :: IDENTITY & ACCESS
-- #############################################################################

-- -----------------------------------------------------------------------------
-- users
-- -----------------------------------------------------------------------------
-- Note what is ABSENT: there is no `role` column. A user is not globally an
-- admin -- they are an admin OF A WORKSPACE. The same person may administer
-- their own workspace and be a plain member of a client's. Role therefore lives
-- on workspace_members. Putting it here is the most common modelling mistake in
-- multi-tenant products and it cannot be undone without a data migration.
-- -----------------------------------------------------------------------------
CREATE TABLE users (
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  email             VARCHAR(255)    NOT NULL,

  -- VARCHAR(255), not CHAR(60), even though bcrypt output is always 60 chars.
  -- The stored value is a modular crypt string that names its own algorithm
  -- ("$2b$12$..."), so when we later migrate to argon2id we can verify old
  -- hashes and write new ones without a schema change. Pinning the column to
  -- one algorithm's length blocks the rotation you will eventually need.
  password_hash     VARCHAR(255)    NOT NULL,

  full_name         VARCHAR(120)    NOT NULL,
  avatar_url        VARCHAR(512)        NULL,
  job_title         VARCHAR(120)        NULL,
  bio               VARCHAR(1000)       NULL,

  -- IANA zone name ('Asia/Kolkata'), not a UTC offset. Offsets change twice a
  -- year under daylight saving; the zone name is stable and lets us render a
  -- due date correctly for a past or future date.
  timezone          VARCHAR(64)     NOT NULL DEFAULT 'UTC',

  -- Users are never hard-deleted (foreign keys below enforce that). Accounts are
  -- disabled instead, which preserves authorship on tasks and messages.
  status            ENUM('active', 'disabled') NOT NULL DEFAULT 'active',

  email_verified_at DATETIME(3)         NULL,
  last_seen_at      DATETIME(3)         NULL,

  created_at        DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                                    ON UPDATE CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),

  -- Login looks users up by email on every attempt, so this index is both a
  -- correctness constraint and the hot path.
  UNIQUE KEY uq_users_email (email),

  -- Supports the dashboard's "online members" panel.
  KEY idx_users_last_seen (last_seen_at)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Application user accounts. Roles are per-workspace, see workspace_members.';


-- -----------------------------------------------------------------------------
-- skills / user_skills
-- -----------------------------------------------------------------------------
-- The profile module needs a skills list. Storing "React, Node, SQL" in a
-- VARCHAR on users would violate 1NF and make "find everyone who knows Node"
-- an unindexable LIKE '%Node%' scan. A junction table keeps it in 3NF and makes
-- that query an index lookup.
-- -----------------------------------------------------------------------------
CREATE TABLE skills (
  -- INT rather than BIGINT: a skills vocabulary is thousands of rows, not
  -- billions, and this id is duplicated into every user_skills row.
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name       VARCHAR(60)  NOT NULL,
  created_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),
  -- Case-insensitive collation means 'React' and 'react' collide here, which is
  -- exactly what we want: one canonical row per skill.
  UNIQUE KEY uq_skills_name (name)
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Canonical skill vocabulary shared across all users.';

CREATE TABLE user_skills (
  user_id  BIGINT UNSIGNED NOT NULL,
  skill_id INT UNSIGNED    NOT NULL,

  -- Composite PK, no surrogate id. The pair IS the identity, and this
  -- simultaneously prevents a user listing the same skill twice.
  -- Column order matters: it makes "skills for this user" an index range scan.
  PRIMARY KEY (user_id, skill_id),

  -- The reverse direction ("who knows skill 7") cannot use the PK, because
  -- skill_id is not its leftmost column. Hence a second index.
  KEY idx_user_skills_skill (skill_id),

  CONSTRAINT fk_user_skills_user
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_user_skills_skill
    FOREIGN KEY (skill_id) REFERENCES skills (id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Many-to-many between users and skills.';


-- -----------------------------------------------------------------------------
-- refresh_tokens
-- -----------------------------------------------------------------------------
-- Access tokens are short-lived JWTs and are NOT stored -- that is the point of
-- a stateless token. Refresh tokens are long-lived and must be revocable, so
-- they are stored. Three decisions worth understanding:
--
-- 1. We store a SHA-256 HASH, never the token. A database leak then yields no
--    usable sessions.
-- 2. SHA-256, not bcrypt. Bcrypt's slowness defends weak human passwords
--    against brute force. A refresh token is 256 bits of CSPRNG output, which
--    is not brute-forceable, so bcrypt would only add ~100ms to every refresh.
--    Fast hashing is correct here.
-- 3. `family_id` implements rotation with reuse detection. Each refresh issues
--    a new token in the same family and revokes the old one. If a token that is
--    already revoked is presented again, it was stolen and replayed -- so we
--    revoke the entire family, logging the attacker and the victim out.
-- -----------------------------------------------------------------------------
CREATE TABLE refresh_tokens (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id        BIGINT UNSIGNED NOT NULL,

  -- One family per login session; survives across rotations.
  family_id      CHAR(36)        NOT NULL COMMENT 'UUID grouping one login session',

  token_hash     CHAR(64)        NOT NULL COMMENT 'SHA-256 hex of the opaque token',

  expires_at     DATETIME(3)     NOT NULL,
  revoked_at     DATETIME(3)         NULL,

  -- Audit trail for "which device did this token become?" during an incident.
  replaced_by_id BIGINT UNSIGNED     NULL,

  user_agent     VARCHAR(255)        NULL,

  -- VARBINARY(16) with INET6_ATON/INET6_NTOA holds both IPv4 and IPv6 in 16
  -- bytes. A VARCHAR(45) would take up to 45 bytes and sort as text, making
  -- subnet range queries impossible.
  ip_address     VARBINARY(16)       NULL,

  created_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),

  -- Refresh looks the token up by hash. Unique also guarantees no collision.
  UNIQUE KEY uq_refresh_tokens_hash (token_hash),

  -- "Active sessions for this user", for the security settings screen and for
  -- logging every device out.
  KEY idx_refresh_tokens_user (user_id, revoked_at, expires_at),

  -- Reuse detection revokes a whole family at once.
  KEY idx_refresh_tokens_family (family_id),

  -- Lets the cleanup job delete expired rows without scanning the table.
  KEY idx_refresh_tokens_expires (expires_at),

  CONSTRAINT fk_refresh_tokens_user
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,

  -- Self-reference for the rotation chain. SET NULL so pruning old rows does
  -- not cascade into deleting the newer token that replaced them.
  CONSTRAINT fk_refresh_tokens_replaced_by
    FOREIGN KEY (replaced_by_id) REFERENCES refresh_tokens (id) ON DELETE SET NULL
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Hashed refresh tokens with rotation families for replay detection.';


-- -----------------------------------------------------------------------------
-- password_reset_tokens
-- -----------------------------------------------------------------------------
-- Same hashing rationale as refresh tokens. `used_at` makes a reset link
-- single-use: without it, a link sitting in an inbox (or a mail server log)
-- stays a valid credential until it expires.
-- -----------------------------------------------------------------------------
CREATE TABLE password_reset_tokens (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id    BIGINT UNSIGNED NOT NULL,
  token_hash CHAR(64)        NOT NULL COMMENT 'SHA-256 hex of the emailed token',
  expires_at DATETIME(3)     NOT NULL,
  used_at    DATETIME(3)         NULL,
  ip_address VARBINARY(16)       NULL COMMENT 'Who requested the reset',
  created_at DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),
  UNIQUE KEY uq_password_reset_hash (token_hash),
  KEY idx_password_reset_user (user_id, used_at),
  KEY idx_password_reset_expires (expires_at),

  CONSTRAINT fk_password_reset_user
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Single-use, expiring password reset tokens (hashed).';


-- #############################################################################
-- SECTION 2 :: TENANCY
-- #############################################################################

-- -----------------------------------------------------------------------------
-- workspaces
-- -----------------------------------------------------------------------------
CREATE TABLE workspaces (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name        VARCHAR(120)    NOT NULL,

  -- URL identifier: /w/acme-engineering rather than /w/42. Nicer to read, and
  -- it stops outsiders from learning how many workspaces exist by counting ids.
  slug        VARCHAR(140)    NOT NULL,

  description VARCHAR(1000)       NULL,
  logo_url    VARCHAR(512)        NULL,
  owner_id    BIGINT UNSIGNED NOT NULL,

  created_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                              ON UPDATE CURRENT_TIMESTAMP(3),
  archived_at DATETIME(3)         NULL,

  PRIMARY KEY (id),
  UNIQUE KEY uq_workspaces_slug (slug),
  KEY idx_workspaces_owner (owner_id),

  -- RESTRICT, not CASCADE. Deleting a user must NOT silently destroy a
  -- workspace and everything in it. The application must require ownership
  -- transfer first; the database refuses the delete until then. This is a
  -- deliberate safety rail against a catastrophic accidental cascade.
  CONSTRAINT fk_workspaces_owner
    FOREIGN KEY (owner_id) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Top-level tenant. All other business data hangs off a workspace.';


-- -----------------------------------------------------------------------------
-- workspace_members
-- -----------------------------------------------------------------------------
-- The authorisation table. Every permission check in the application resolves
-- to a lookup here, which is why it is deliberately narrow and fully indexed.
-- -----------------------------------------------------------------------------
CREATE TABLE workspace_members (
  workspace_id BIGINT UNSIGNED NOT NULL,
  user_id      BIGINT UNSIGNED NOT NULL,

  -- admin   : full control, including billing and deletion
  -- manager : create/modify projects and tasks, invite members
  -- member  : work on assigned tasks, participate in chat
  role         ENUM('admin', 'manager', 'member') NOT NULL DEFAULT 'member',

  invited_by   BIGINT UNSIGNED     NULL,
  joined_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  -- (workspace_id, user_id) serves two things at once: the authorisation point
  -- lookup ("what is user 8 in workspace 3?"), and the member list for a
  -- workspace as a contiguous index range.
  PRIMARY KEY (workspace_id, user_id),

  -- The mirrored index answers "which workspaces does this user belong to?",
  -- needed on every page load to build the workspace switcher. It cannot use
  -- the PK because user_id is not the leftmost column. Both columns are in the
  -- index, so this is a COVERING index -- the query is answered from the index
  -- alone without touching the row data.
  KEY idx_workspace_members_user (user_id, workspace_id),

  CONSTRAINT fk_workspace_members_workspace
    FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
  CONSTRAINT fk_workspace_members_user
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_workspace_members_invited_by
    FOREIGN KEY (invited_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Workspace membership and the role that drives RBAC.';


-- -----------------------------------------------------------------------------
-- workspace_invites
-- -----------------------------------------------------------------------------
-- Invites target an EMAIL, not a user id, because the invitee may not have an
-- account yet. That is the whole reason this table exists separately from
-- workspace_members.
--
-- We want "at most one PENDING invite per email per workspace", but a plain
-- UNIQUE (workspace_id, email) would also block re-inviting someone whose
-- earlier invite expired. MariaDB has no partial/filtered unique indexes
-- (PostgreSQL does), so this rule is enforced in the service layer inside a
-- transaction. The non-unique index below makes that check fast.
-- -----------------------------------------------------------------------------
CREATE TABLE workspace_invites (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  workspace_id     BIGINT UNSIGNED NOT NULL,
  email            VARCHAR(255)    NOT NULL,
  role             ENUM('admin', 'manager', 'member') NOT NULL DEFAULT 'member',
  token_hash       CHAR(64)        NOT NULL COMMENT 'SHA-256 hex of the emailed token',
  invited_by       BIGINT UNSIGNED     NULL,
  expires_at       DATETIME(3)     NOT NULL,
  accepted_at      DATETIME(3)         NULL,

  -- Which account ultimately claimed the invite. Useful when the invite went to
  -- a personal address but was accepted by a work account.
  accepted_user_id BIGINT UNSIGNED     NULL,

  created_at       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),
  UNIQUE KEY uq_workspace_invites_token (token_hash),
  KEY idx_workspace_invites_pending (workspace_id, email, accepted_at),
  KEY idx_workspace_invites_email (email),
  KEY idx_workspace_invites_expires (expires_at),

  CONSTRAINT fk_workspace_invites_workspace
    FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
  CONSTRAINT fk_workspace_invites_invited_by
    FOREIGN KEY (invited_by) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_workspace_invites_accepted_user
    FOREIGN KEY (accepted_user_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Pending email invitations to join a workspace.';


-- -----------------------------------------------------------------------------
-- labels
-- -----------------------------------------------------------------------------
-- Scoped to the workspace, not the project, so the same "bug" label is reusable
-- across every project and reporting can group by it workspace-wide.
-- -----------------------------------------------------------------------------
CREATE TABLE labels (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  workspace_id BIGINT UNSIGNED NOT NULL,
  name         VARCHAR(60)     NOT NULL,
  color        CHAR(7)         NOT NULL DEFAULT '#6366F1' COMMENT 'Hex colour, #RRGGBB',
  created_at   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),
  UNIQUE KEY uq_labels_workspace_name (workspace_id, name),

  -- A CHECK constraint puts validation where it cannot be bypassed. The API
  -- validates this too, for a good error message -- but a migration script or a
  -- manual UPDATE bypasses the API entirely, and the database still holds.
  CONSTRAINT chk_labels_color_hex CHECK (color REGEXP '^#[0-9A-Fa-f]{6}$'),

  CONSTRAINT fk_labels_workspace
    FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Workspace-wide task labels.';


-- #############################################################################
-- SECTION 3 :: WORK
-- #############################################################################

-- -----------------------------------------------------------------------------
-- projects
-- -----------------------------------------------------------------------------
CREATE TABLE projects (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  workspace_id  BIGINT UNSIGNED NOT NULL,

  -- Short prefix for human task ids: project_key 'TS' yields 'TS-101'.
  project_key   VARCHAR(10)     NOT NULL,

  name          VARCHAR(160)    NOT NULL,
  description   TEXT                NULL,

  status        ENUM('planning', 'active', 'on_hold', 'completed', 'archived')
                                NOT NULL DEFAULT 'planning',
  priority      ENUM('low', 'medium', 'high', 'critical')
                                NOT NULL DEFAULT 'medium',

  -- DATE, not DATETIME: a project starting "on 1 March" has no meaningful time
  -- of day, and storing midnight invites timezone bugs at the boundary.
  start_date    DATE                NULL,
  end_date      DATE                NULL,

  created_by    BIGINT UNSIGNED NOT NULL,

  -- Monotonic counter for minting task numbers. Incremented inside the same
  -- transaction that inserts the task, under `SELECT ... FOR UPDATE`.
  --
  -- Why not COUNT(*) + 1? Two concurrent inserts both read the same count and
  -- both produce TS-42. Why not a global AUTO_INCREMENT? Because numbering must
  -- restart per project, and because deleted tasks must not renumber the rest.
  task_sequence INT UNSIGNED    NOT NULL DEFAULT 0,

  created_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                                ON UPDATE CURRENT_TIMESTAMP(3),
  archived_at   DATETIME(3)         NULL,

  PRIMARY KEY (id),

  -- Task keys must be unambiguous within a workspace.
  UNIQUE KEY uq_projects_workspace_key (workspace_id, project_key),

  -- Serves the project list: filter by workspace and status, newest first.
  KEY idx_projects_workspace_status (workspace_id, status, created_at),
  KEY idx_projects_created_by (created_by),

  CONSTRAINT chk_projects_date_order
    CHECK (start_date IS NULL OR end_date IS NULL OR end_date >= start_date),

  CONSTRAINT fk_projects_workspace
    FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
  CONSTRAINT fk_projects_created_by
    FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Projects within a workspace.';


-- -----------------------------------------------------------------------------
-- project_members
-- -----------------------------------------------------------------------------
-- Workspace membership grants access to the workspace; project membership
-- narrows it. A contractor can be a workspace member while only seeing one
-- project. Two levels are what make that expressible.
-- -----------------------------------------------------------------------------
CREATE TABLE project_members (
  project_id BIGINT UNSIGNED NOT NULL,
  user_id    BIGINT UNSIGNED NOT NULL,
  role       ENUM('lead', 'member') NOT NULL DEFAULT 'member',
  added_at   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (project_id, user_id),
  KEY idx_project_members_user (user_id, project_id),

  CONSTRAINT fk_project_members_project
    FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE,
  CONSTRAINT fk_project_members_user
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Per-project membership, narrowing workspace access.';


-- -----------------------------------------------------------------------------
-- board_columns
-- -----------------------------------------------------------------------------
-- The five columns from the spec (Backlog, To Do, In Progress, Review, Done)
-- are ROWS here, not an ENUM on tasks. An ENUM would force every team onto one
-- identical workflow and make "add a QA column" a schema migration. Rows cost
-- one join and make the board configurable, which is a feature.
--
-- The application seeds these five per project on creation.
-- -----------------------------------------------------------------------------
CREATE TABLE board_columns (
  id             BIGINT UNSIGNED   NOT NULL AUTO_INCREMENT,
  project_id     BIGINT UNSIGNED   NOT NULL,
  name           VARCHAR(60)       NOT NULL,

  -- A plain integer is fine HERE, unlike tasks.board_rank below. A board has
  -- roughly five columns and they are reordered rarely, so renumbering all of
  -- them in one UPDATE is cheap. Tasks are thousands of rows reordered
  -- constantly, which is a completely different problem.
  position       SMALLINT UNSIGNED NOT NULL,

  -- Optional Kanban work-in-progress cap, surfaced as a warning in the UI.
  wip_limit      SMALLINT UNSIGNED     NULL,

  -- Marks the terminal column. Moving a task here sets tasks.completed_at,
  -- which is what "Completed Tasks" and cycle-time analytics count. Without an
  -- explicit flag we would be matching on the literal name 'Done', which breaks
  -- the moment a team renames it to 'Shipped'.
  is_done_column TINYINT(1)        NOT NULL DEFAULT 0,

  created_at     DATETIME(3)       NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),
  UNIQUE KEY uq_board_columns_project_name (project_id, name),

  -- Not UNIQUE on (project_id, position): a reorder temporarily needs two
  -- columns to share a position mid-transaction, and a unique index would
  -- reject that intermediate state.
  KEY idx_board_columns_project_position (project_id, position),

  CONSTRAINT fk_board_columns_project
    FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Configurable Kanban columns, one set per project.';


-- -----------------------------------------------------------------------------
-- tasks
-- -----------------------------------------------------------------------------
CREATE TABLE tasks (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  project_id       BIGINT UNSIGNED NOT NULL,
  column_id        BIGINT UNSIGNED NOT NULL,

  -- Per-project sequence. Combined with projects.project_key this renders as
  -- 'TS-101' -- what people actually say out loud in standups.
  task_number      INT UNSIGNED    NOT NULL,

  title            VARCHAR(255)    NOT NULL,
  description      MEDIUMTEXT          NULL,

  priority         ENUM('low', 'medium', 'high', 'critical') NOT NULL DEFAULT 'medium',

  assignee_id      BIGINT UNSIGNED     NULL,
  reporter_id      BIGINT UNSIGNED NOT NULL,

  due_date         DATE                NULL,

  -- Minutes, as an integer. Never a FLOAT -- binary floating point cannot
  -- represent 0.1 exactly, so summing estimates would drift.
  estimate_minutes INT UNSIGNED        NULL,

  -- FRACTIONAL RANKING for drag-and-drop ordering.
  --
  -- With an integer `position`, dropping a card between positions 3 and 4 means
  -- renumbering every card below it -- dozens of UPDATEs for one drag, and two
  -- users dragging at once corrupt each other's numbering.
  --
  -- With a fractional rank, the same drop is ONE update: the new rank is the
  -- midpoint of its neighbours, (3.0 + 4.0) / 2 = 3.5. Nothing else moves.
  -- DECIMAL(30,15) allows roughly 49 successive midpoint insertions between two
  -- adjacent values before precision runs out; a periodic rebalance job
  -- respaces a column when gaps get too tight.
  --
  -- Jira uses LexoRank, a string-based variant of the same idea that never runs
  -- out of precision but is harder to read and debug. DECIMAL is the right
  -- trade-off at our scale.
  board_rank       DECIMAL(30,15)  NOT NULL,

  -- Set when the task enters a column flagged is_done_column. Stored rather than
  -- derived, because cycle-time analytics need to know WHEN it completed, and a
  -- task can be reopened.
  completed_at     DATETIME(3)         NULL,

  created_at       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
                                   ON UPDATE CURRENT_TIMESTAMP(3),

  -- Soft delete. A hard DELETE would orphan the activity timeline and break
  -- comment threads that reference this task. Every read path must filter
  -- `deleted_at IS NULL`, which is the cost of this choice.
  deleted_at       DATETIME(3)         NULL,

  PRIMARY KEY (id),

  UNIQUE KEY uq_tasks_project_number (project_id, task_number),

  -- THE board query index. `WHERE project_id = ? ORDER BY column_id, board_rank`
  -- is satisfied entirely by walking this index in order -- no filesort, which
  -- is what would otherwise dominate the cost of loading a board.
  KEY idx_tasks_board (project_id, column_id, board_rank),

  -- "My tasks, soonest due first" -- the dashboard's primary widget.
  KEY idx_tasks_assignee_due (assignee_id, due_date),

  -- Lets the Python reminder worker find tasks due tomorrow without a full scan.
  KEY idx_tasks_due_date (due_date),

  -- Throughput analytics: completed tasks per project over a period.
  KEY idx_tasks_project_completed (project_id, completed_at),

  KEY idx_tasks_column (column_id),
  KEY idx_tasks_reporter (reporter_id),

  CONSTRAINT fk_tasks_project
    FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE,

  -- RESTRICT: deleting a column that still holds tasks must fail. The
  -- application requires the user to move or delete the tasks first, rather
  -- than silently destroying work.
  CONSTRAINT fk_tasks_column
    FOREIGN KEY (column_id) REFERENCES board_columns (id) ON DELETE RESTRICT,

  -- SET NULL: an unassigned task is a valid state, so a departing user's tasks
  -- simply become unassigned rather than blocking their removal.
  CONSTRAINT fk_tasks_assignee
    FOREIGN KEY (assignee_id) REFERENCES users (id) ON DELETE SET NULL,

  -- RESTRICT: every task must retain a reporter for accountability. Users are
  -- disabled, not deleted, so this never blocks normal operation.
  CONSTRAINT fk_tasks_reporter
    FOREIGN KEY (reporter_id) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Work items on a project board.';


-- -----------------------------------------------------------------------------
-- task_comments
-- -----------------------------------------------------------------------------
CREATE TABLE task_comments (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  task_id    BIGINT UNSIGNED NOT NULL,
  author_id  BIGINT UNSIGNED NOT NULL,
  body       TEXT            NOT NULL,

  -- Self-reference gives one level of threaded replies.
  parent_id  BIGINT UNSIGNED     NULL,

  edited_at  DATETIME(3)         NULL,
  deleted_at DATETIME(3)         NULL,
  created_at DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),

  -- Comments are always read as "this task's comments, oldest first".
  KEY idx_task_comments_task (task_id, created_at),
  KEY idx_task_comments_author (author_id),
  KEY idx_task_comments_parent (parent_id),

  CONSTRAINT fk_task_comments_task
    FOREIGN KEY (task_id) REFERENCES tasks (id) ON DELETE CASCADE,
  CONSTRAINT fk_task_comments_author
    FOREIGN KEY (author_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_task_comments_parent
    FOREIGN KEY (parent_id) REFERENCES task_comments (id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Threaded comments on tasks.';


-- -----------------------------------------------------------------------------
-- task_labels / task_watchers
-- -----------------------------------------------------------------------------
CREATE TABLE task_labels (
  task_id  BIGINT UNSIGNED NOT NULL,
  label_id BIGINT UNSIGNED NOT NULL,

  PRIMARY KEY (task_id, label_id),
  -- "All tasks with label 7" -- needed for board filtering.
  KEY idx_task_labels_label (label_id),

  CONSTRAINT fk_task_labels_task
    FOREIGN KEY (task_id) REFERENCES tasks (id) ON DELETE CASCADE,
  CONSTRAINT fk_task_labels_label
    FOREIGN KEY (label_id) REFERENCES labels (id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Many-to-many between tasks and labels.';

-- Watchers drive notification fan-out: anyone watching a task hears about every
-- change to it, whether or not they are the assignee.
CREATE TABLE task_watchers (
  task_id    BIGINT UNSIGNED NOT NULL,
  user_id    BIGINT UNSIGNED NOT NULL,
  created_at DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (task_id, user_id),
  KEY idx_task_watchers_user (user_id),

  CONSTRAINT fk_task_watchers_task
    FOREIGN KEY (task_id) REFERENCES tasks (id) ON DELETE CASCADE,
  CONSTRAINT fk_task_watchers_user
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Users subscribed to notifications for a task.';


-- #############################################################################
-- SECTION 4 :: FILES
-- #############################################################################

-- -----------------------------------------------------------------------------
-- files, task_files, message_files
-- -----------------------------------------------------------------------------
-- One registry of uploaded blobs, plus a narrow join table per attachment point.
--
-- The tempting alternative is a POLYMORPHIC association -- a single
-- `attachments` table with (attachable_type, attachable_id) columns. Every blog
-- tutorial shows it, and it is wrong here for one decisive reason: a
-- polymorphic column CANNOT HAVE A FOREIGN KEY. The database can no longer tell
-- whether attachable_id=9 refers to a real row, so orphaned attachments
-- accumulate silently and nothing catches it.
--
-- Two four-column join tables restore referential integrity, and adding a third
-- attachment point later is a five-line migration.
--
-- Note the contrast with `notifications` further down, where we DO accept a
-- polymorphic reference -- because there, dangling pointers are harmless by
-- design. The pattern is not universally bad; it is bad when integrity matters.
-- -----------------------------------------------------------------------------
CREATE TABLE files (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  workspace_id    BIGINT UNSIGNED NOT NULL,
  uploader_id     BIGINT UNSIGNED NOT NULL,

  -- Path/key in the storage backend (local disk now, S3-compatible later).
  -- Never the original filename: user-supplied names collide, and they carry
  -- path-traversal payloads like '../../.env'.
  storage_key     VARCHAR(512)    NOT NULL,

  -- Kept only to set Content-Disposition on download.
  original_name   VARCHAR(255)    NOT NULL,

  -- Detected server-side from the file's magic bytes, never trusted from the
  -- upload's Content-Type header, which a client can set to anything.
  mime_type       VARCHAR(255)    NOT NULL,

  size_bytes      BIGINT UNSIGNED NOT NULL,

  -- Enables deduplication and integrity verification.
  checksum_sha256 CHAR(64)            NULL,

  created_at      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),
  UNIQUE KEY uq_files_storage_key (storage_key),
  KEY idx_files_workspace (workspace_id, created_at),
  KEY idx_files_uploader (uploader_id),
  KEY idx_files_checksum (checksum_sha256),

  CONSTRAINT chk_files_size_positive CHECK (size_bytes > 0),

  CONSTRAINT fk_files_workspace
    FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
  CONSTRAINT fk_files_uploader
    FOREIGN KEY (uploader_id) REFERENCES users (id) ON DELETE RESTRICT
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Registry of uploaded files. Bytes live in object storage, metadata here.';

CREATE TABLE task_files (
  task_id     BIGINT UNSIGNED NOT NULL,
  file_id     BIGINT UNSIGNED NOT NULL,
  attached_by BIGINT UNSIGNED     NULL,
  attached_at DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (task_id, file_id),
  KEY idx_task_files_file (file_id),

  CONSTRAINT fk_task_files_task
    FOREIGN KEY (task_id) REFERENCES tasks (id) ON DELETE CASCADE,
  CONSTRAINT fk_task_files_file
    FOREIGN KEY (file_id) REFERENCES files (id) ON DELETE CASCADE,
  CONSTRAINT fk_task_files_attached_by
    FOREIGN KEY (attached_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Files attached to tasks.';


-- #############################################################################
-- SECTION 5 :: COMMUNICATION
-- #############################################################################

-- -----------------------------------------------------------------------------
-- conversations
-- -----------------------------------------------------------------------------
-- One table for all three chat surfaces from the spec -- team channels, project
-- chat, and direct messages -- discriminated by `type`. They share every
-- behaviour that matters (membership, messages, reactions, read state), so
-- splitting them into three tables would triple the message-handling code for
-- no benefit.
-- -----------------------------------------------------------------------------
CREATE TABLE conversations (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  workspace_id    BIGINT UNSIGNED NOT NULL,

  -- channel : a named workspace-wide room
  -- project : auto-created and bound to one project
  -- direct  : a 1:1 DM
  type            ENUM('channel', 'project', 'direct') NOT NULL,

  project_id      BIGINT UNSIGNED     NULL,

  -- NULL for DMs, whose title is rendered from the other participant.
  name            VARCHAR(120)        NULL,
  topic           VARCHAR(500)        NULL,
  is_private      TINYINT(1)      NOT NULL DEFAULT 0,
  created_by      BIGINT UNSIGNED     NULL,

  -- Deterministic key enforcing "exactly one DM per pair of users":
  -- SHA-256 of the two user ids sorted ascending and joined. Without it,
  -- Priya opening a DM with Arjun at the same moment he opens one with her
  -- creates two conversations, and messages split across both.
  dm_key          CHAR(64)            NULL,

  -- DENORMALISED, on purpose. The chat sidebar sorts conversations by most
  -- recent activity. Deriving that needs MAX(messages.created_at) per
  -- conversation -- a correlated aggregate over the largest table in the
  -- schema, on every page load. We instead update this column in the same
  -- transaction that inserts a message: one extra indexed write to remove a
  -- repeated expensive read.
  --
  -- This deliberately breaks 3NF. Normalisation is the default, not a rule;
  -- when a denormalised column is written in exactly one place and guarded by a
  -- transaction, the consistency risk is bounded and the win is large.
  last_message_at DATETIME(3)         NULL,

  created_at      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),

  UNIQUE KEY uq_conversations_dm_key (dm_key),

  -- The sidebar query: this workspace's conversations, most recent first.
  KEY idx_conversations_workspace_recent (workspace_id, last_message_at),
  KEY idx_conversations_workspace_type (workspace_id, type),
  KEY idx_conversations_project (project_id),

  -- A DM must have a dm_key; nothing else may have one. Enforcing this in SQL
  -- means the uniqueness guarantee above cannot be bypassed by a bug that
  -- forgets to compute the key.
  CONSTRAINT chk_conversations_dm_key
    CHECK ((type = 'direct' AND dm_key IS NOT NULL) OR (type <> 'direct' AND dm_key IS NULL)),

  -- A project conversation must name its project.
  CONSTRAINT chk_conversations_project_ref
    CHECK ((type = 'project' AND project_id IS NOT NULL) OR type <> 'project'),

  CONSTRAINT fk_conversations_workspace
    FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
  CONSTRAINT fk_conversations_project
    FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE,
  CONSTRAINT fk_conversations_created_by
    FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Chat containers: channels, project rooms, and DMs.';


-- -----------------------------------------------------------------------------
-- messages
-- -----------------------------------------------------------------------------
-- The highest-volume table in the schema. Created before conversation_members
-- because that table holds a foreign key pointing here.
-- -----------------------------------------------------------------------------
CREATE TABLE messages (
  id              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  conversation_id BIGINT UNSIGNED NOT NULL,
  sender_id       BIGINT UNSIGNED NOT NULL,

  -- Nullable: a message may be an attachment with no text.
  body            TEXT                NULL,

  -- Thread root, for replies.
  parent_id       BIGINT UNSIGNED     NULL,

  edited_at       DATETIME(3)         NULL,
  deleted_at      DATETIME(3)         NULL,
  created_at      DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),

  -- KEYSET PAGINATION index. Chat scrolls backwards: "50 messages in
  -- conversation 12 before id 90210". That is
  --   WHERE conversation_id = 12 AND id < 90210 ORDER BY id DESC LIMIT 50
  -- which this index answers by walking backwards from an exact position.
  --
  -- The naive alternative, OFFSET 5000, forces the database to read and discard
  -- 5000 rows on every page, so cost grows with depth. Worse, if a new message
  -- arrives mid-scroll, every subsequent offset shifts and the user sees a
  -- duplicate or misses one. Keyset pagination has neither problem.
  KEY idx_messages_conversation (conversation_id, id),

  KEY idx_messages_parent (parent_id, id),
  KEY idx_messages_sender (sender_id),

  -- Satisfies the spec's "message search" requirement with a real inverted
  -- index. `LIKE '%urgent%'` cannot use any index and degrades into a full scan
  -- as history grows.
  --
  -- Limits worth knowing: InnoDB FULLTEXT tokenises on whitespace, so it does
  -- not match partial words or CJK text (MariaDB has no ngram parser; MySQL
  -- does). It also has a default minimum token length of 3. If search becomes a
  -- headline feature, the answer is a dedicated engine such as Meilisearch --
  -- not a bigger LIKE.
  FULLTEXT KEY ft_messages_body (body),

  CONSTRAINT fk_messages_conversation
    FOREIGN KEY (conversation_id) REFERENCES conversations (id) ON DELETE CASCADE,
  CONSTRAINT fk_messages_sender
    FOREIGN KEY (sender_id) REFERENCES users (id) ON DELETE RESTRICT,
  CONSTRAINT fk_messages_parent
    FOREIGN KEY (parent_id) REFERENCES messages (id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Chat messages. Paginated by keyset on (conversation_id, id).';


-- -----------------------------------------------------------------------------
-- conversation_members
-- -----------------------------------------------------------------------------
-- Read receipts and unread counts both come from ONE pointer per member:
-- last_read_message_id.
--
-- The obvious alternative is a message_reads table with a row per (message,
-- user). In a 50-person channel that is 50 INSERTs every time one message is
-- read -- write amplification that will dominate your database load, for data
-- nobody queries.
--
-- With a pointer, the unread count is
--   SELECT COUNT(*) FROM messages
--   WHERE conversation_id = ? AND id > ? AND deleted_at IS NULL
-- which is a bounded range scan on an index we already have.
--
-- What we give up: we cannot answer "at what time did Priya read message
-- #4471". No product feature needs that, so it is the right trade.
-- -----------------------------------------------------------------------------
CREATE TABLE conversation_members (
  conversation_id      BIGINT UNSIGNED NOT NULL,
  user_id              BIGINT UNSIGNED NOT NULL,

  -- High-water mark of what this user has seen.
  last_read_message_id BIGINT UNSIGNED     NULL,

  -- all      : notify on every message
  -- mentions : notify only when @-mentioned
  -- none     : never notify
  notification_level   ENUM('all', 'mentions', 'none') NOT NULL DEFAULT 'all',

  muted_until          DATETIME(3)         NULL,
  joined_at            DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (conversation_id, user_id),

  -- "Which conversations am I in?" -- the sidebar, on every page load.
  KEY idx_conversation_members_user (user_id, conversation_id),
  KEY idx_conversation_members_last_read (last_read_message_id),

  CONSTRAINT fk_conversation_members_conversation
    FOREIGN KEY (conversation_id) REFERENCES conversations (id) ON DELETE CASCADE,
  CONSTRAINT fk_conversation_members_user
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,

  -- SET NULL rather than CASCADE: if the last-read message is hard-deleted, the
  -- membership must survive. Losing the pointer marks the conversation unread,
  -- which is a harmless outcome; losing the membership row is not.
  CONSTRAINT fk_conversation_members_last_read
    FOREIGN KEY (last_read_message_id) REFERENCES messages (id) ON DELETE SET NULL
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Conversation membership, read state, and notification preferences.';


-- -----------------------------------------------------------------------------
-- message_reactions
-- -----------------------------------------------------------------------------
CREATE TABLE message_reactions (
  message_id BIGINT UNSIGNED NOT NULL,
  user_id    BIGINT UNSIGNED NOT NULL,

  -- The emoji is stored as its literal Unicode sequence rather than a shortcode
  -- like ':thumbsup:', so we are not maintaining a mapping table that drifts
  -- from the emoji standard. VARCHAR(32) accommodates multi-codepoint sequences
  -- (skin-tone modifiers, ZWJ families) which can exceed 20 bytes.
  --
  -- THIS is why the whole schema is utf8mb4: emoji are 4-byte codepoints, and
  -- MySQL's 3-byte 'utf8' physically cannot store them.
  emoji      VARCHAR(32)     NOT NULL,

  created_at DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  -- The triple is the identity: one user, one emoji, one message. Prevents
  -- double-reacting with no extra application logic.
  PRIMARY KEY (message_id, user_id, emoji),

  KEY idx_message_reactions_user (user_id),

  CONSTRAINT fk_message_reactions_message
    FOREIGN KEY (message_id) REFERENCES messages (id) ON DELETE CASCADE,
  CONSTRAINT fk_message_reactions_user
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Emoji reactions on messages.';


CREATE TABLE message_files (
  message_id BIGINT UNSIGNED NOT NULL,
  file_id    BIGINT UNSIGNED NOT NULL,

  PRIMARY KEY (message_id, file_id),
  KEY idx_message_files_file (file_id),

  CONSTRAINT fk_message_files_message
    FOREIGN KEY (message_id) REFERENCES messages (id) ON DELETE CASCADE,
  CONSTRAINT fk_message_files_file
    FOREIGN KEY (file_id) REFERENCES files (id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Files attached to chat messages.';


-- #############################################################################
-- SECTION 6 :: CROSS-CUTTING
-- #############################################################################

-- -----------------------------------------------------------------------------
-- notifications
-- -----------------------------------------------------------------------------
-- A per-user inbox. `title` and `body` are DENORMALISED COPIES of the text at
-- the moment the event happened, not joins resolved at read time.
--
-- That is intentional. A notification is a historical record: "Arjun assigned
-- you TS-101" should still read correctly after the task is renamed or deleted.
-- Rendering it from live data would either change the past or crash on a
-- missing row. This is the same reason an invoice stores the price it was sold
-- at instead of joining to the current product price.
--
-- Because the text is self-contained, `entity_type`/`entity_id` can safely be a
-- polymorphic reference with NO foreign key: it is only used to build a
-- click-through link, and a dead link on a deleted task is an acceptable
-- outcome. Compare `files` above, where we rejected exactly this pattern --
-- there, a dangling reference means silently orphaned data.
-- -----------------------------------------------------------------------------
CREATE TABLE notifications (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,

  -- Recipient.
  user_id      BIGINT UNSIGNED NOT NULL,

  -- Who caused it. NULL for system-generated events like a due-date reminder.
  actor_id     BIGINT UNSIGNED     NULL,

  -- A CLOSED set, because the frontend switches on it to pick an icon and build
  -- a link. An unrecognised value would render a blank row, so the database
  -- rejecting a typo is a feature. Contrast activities.verb below.
  type         ENUM(
                 'task_assigned', 'task_created', 'task_updated', 'task_commented',
                 'task_due_soon', 'mention', 'message_received',
                 'project_updated', 'workspace_invite'
               ) NOT NULL,

  title        VARCHAR(255)    NOT NULL,
  body         VARCHAR(500)        NULL,

  workspace_id BIGINT UNSIGNED     NULL,
  entity_type  ENUM('task', 'project', 'message', 'workspace', 'comment') NULL,
  entity_id    BIGINT UNSIGNED     NULL COMMENT 'Deliberately no FK; see table comment',

  read_at      DATETIME(3)         NULL,
  created_at   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),

  -- The unread badge, rendered on every single page load. `read_at` sits second
  -- so `WHERE user_id = ? AND read_at IS NULL` is a pure index range, and `id`
  -- third gives newest-first ordering with no filesort.
  KEY idx_notifications_user_unread (user_id, read_at, id),

  -- The full notification list, newest first.
  KEY idx_notifications_user_created (user_id, created_at),

  KEY idx_notifications_actor (actor_id),

  CONSTRAINT fk_notifications_user
    FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
  CONSTRAINT fk_notifications_actor
    FOREIGN KEY (actor_id) REFERENCES users (id) ON DELETE SET NULL,
  CONSTRAINT fk_notifications_workspace
    FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Per-user notification inbox with denormalised display text.';


-- -----------------------------------------------------------------------------
-- activities
-- -----------------------------------------------------------------------------
-- The audit log behind the Activity Timeline. APPEND-ONLY: rows are inserted
-- and never updated or deleted. That property is what makes it trustworthy as
-- an audit trail, and it also means we never pay for index maintenance on
-- updates.
--
-- Growth is the real design concern -- this becomes the largest table in the
-- system. It is why `metadata` is a single JSON blob rather than 20 sparse
-- columns, and why the indexes are narrow. Long term the answer is range
-- partitioning by month with old partitions dropped or archived to cold
-- storage; that is a migration for when volume justifies it, not day one.
-- -----------------------------------------------------------------------------
CREATE TABLE activities (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  workspace_id BIGINT UNSIGNED NOT NULL,

  -- Denormalised from the entity so the project timeline does not need a join
  -- per row to filter. NULL for workspace-level events.
  project_id   BIGINT UNSIGNED     NULL,

  -- NULL for system actions (the reminder worker, a scheduled archive).
  actor_id     BIGINT UNSIGNED     NULL,

  -- VARCHAR, NOT an ENUM -- the opposite of notifications.type, deliberately.
  -- Two reasons:
  --   1. The verb vocabulary grows with every feature we ship
  --      ('task.created', 'file.uploaded', 'member.invited', ...), and altering
  --      an ENUM on the largest table in the schema rebuilds the whole table.
  --   2. The timeline renders verbs generically. An unknown verb degrades to
  --      plain text rather than breaking the page, so a closed set buys nothing.
  verb         VARCHAR(64)     NOT NULL COMMENT 'Dotted event name, e.g. task.created',

  entity_type  VARCHAR(32)         NULL,
  entity_id    BIGINT UNSIGNED     NULL,

  -- Event-specific detail: {"from":"To Do","to":"In Progress"}. Schemaless by
  -- nature, since every verb carries different fields.
  --
  -- MariaDB 10.4 has no native JSON type -- `JSON` is an alias for LONGTEXT.
  -- We declare LONGTEXT explicitly and add the validity CHECK ourselves, so the
  -- intent is visible and malformed JSON is rejected at write time rather than
  -- discovered when a reader tries to parse it.
  metadata     LONGTEXT            NULL,

  created_at   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  PRIMARY KEY (id),

  -- Workspace timeline, newest first. `id` rather than `created_at` because it
  -- is narrower, already unique, and monotonic -- so it orders identically
  -- while allowing keyset pagination.
  KEY idx_activities_workspace (workspace_id, id),

  -- Project timeline.
  KEY idx_activities_project (project_id, id),

  -- "Recent activity" on a user profile.
  KEY idx_activities_actor (actor_id, id),

  -- "Everything that ever happened to task 4471" -- the task history panel.
  KEY idx_activities_entity (entity_type, entity_id, id),

  CONSTRAINT chk_activities_metadata_json
    CHECK (metadata IS NULL OR JSON_VALID(metadata)),

  CONSTRAINT fk_activities_workspace
    FOREIGN KEY (workspace_id) REFERENCES workspaces (id) ON DELETE CASCADE,
  CONSTRAINT fk_activities_project
    FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE,

  -- SET NULL, never RESTRICT: the audit log must not be the reason a user
  -- cannot be removed, and it must not vanish when they are.
  CONSTRAINT fk_activities_actor
    FOREIGN KEY (actor_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB ROW_FORMAT=DYNAMIC
  DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  COMMENT='Append-only audit log powering the activity timeline.';
