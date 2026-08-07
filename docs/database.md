# TeamSync Database Design

**Engine:** MariaDB 10.4 (InnoDB) · **Charset:** `utf8mb4` / `utf8mb4_unicode_ci` · **25 tables**

The authoritative source is [`001_initial_schema.sql`](../apps/api/src/db/migrations/001_initial_schema.sql),
which carries per-column rationale inline. This document covers what the SQL cannot:
the shape of the model, the cross-cutting decisions, and why each index exists.

---

## 1. Entity relationship diagram

The model splits into four cohesive groups plus two cross-cutting tables. Diagrams
are per group, because a single 25-table diagram is unreadable and hides structure.

### 1.1 Overview

```mermaid
erDiagram
    users            ||--o{ workspace_members : "member of"
    workspaces       ||--o{ workspace_members : "has"
    workspaces       ||--o{ projects          : "contains"
    projects         ||--o{ board_columns     : "has"
    board_columns    ||--o{ tasks             : "holds"
    workspaces       ||--o{ conversations     : "contains"
    conversations    ||--o{ messages          : "holds"
    workspaces       ||--o{ files             : "stores"
    workspaces       ||--o{ activities        : "logs"
    users            ||--o{ notifications     : "receives"
```

### 1.2 Identity and access

```mermaid
erDiagram
    users {
        bigint  id PK
        varchar email UK "case-insensitive collation"
        varchar password_hash "modular crypt string"
        varchar full_name
        varchar timezone "IANA zone name"
        enum    status "active | disabled"
        datetime last_seen_at
    }
    skills {
        int     id PK
        varchar name UK
    }
    user_skills {
        bigint user_id PK,FK
        int    skill_id PK,FK
    }
    refresh_tokens {
        bigint    id PK
        bigint    user_id FK
        char      family_id "rotation family"
        char      token_hash UK "SHA-256"
        datetime  expires_at
        datetime  revoked_at
        bigint    replaced_by_id FK
        varbinary ip_address "INET6_ATON"
    }
    password_reset_tokens {
        bigint   id PK
        bigint   user_id FK
        char     token_hash UK "SHA-256"
        datetime expires_at
        datetime used_at "single use"
    }

    users ||--o{ user_skills           : "lists"
    skills ||--o{ user_skills          : "listed by"
    users ||--o{ refresh_tokens        : "owns"
    users ||--o{ password_reset_tokens : "requests"
    refresh_tokens |o--o| refresh_tokens : "replaced by"
```

Note `users` has **no `role` column**. See §2.1.

### 1.3 Tenancy

```mermaid
erDiagram
    workspaces {
        bigint  id PK
        varchar name
        varchar slug UK "URL identifier"
        bigint  owner_id FK "ON DELETE RESTRICT"
        datetime archived_at
    }
    workspace_members {
        bigint id workspace_id PK,FK
        bigint user_id PK,FK
        enum   role "admin | manager | member"
        bigint invited_by FK
    }
    workspace_invites {
        bigint   id PK
        bigint   workspace_id FK
        varchar  email "invitee may have no account yet"
        enum     role
        char     token_hash UK
        datetime expires_at
        datetime accepted_at
    }
    labels {
        bigint  id PK
        bigint  workspace_id FK
        varchar name
        char    color "CHECK hex format"
    }

    workspaces ||--o{ workspace_members : "grants access via"
    workspaces ||--o{ workspace_invites : "issues"
    workspaces ||--o{ labels            : "defines"
    users      ||--o{ workspace_members : "holds role in"
```

### 1.4 Work tracking

```mermaid
erDiagram
    projects {
        bigint  id PK
        bigint  workspace_id FK
        varchar project_key "TS -> TS-101"
        enum    status
        enum    priority
        date    start_date
        date    end_date "CHECK >= start_date"
        int     task_sequence "counter, FOR UPDATE"
    }
    project_members {
        bigint project_id PK,FK
        bigint user_id PK,FK
        enum   role "lead | member"
    }
    board_columns {
        bigint   id PK
        bigint   project_id FK
        varchar  name "rows, not an ENUM"
        smallint position
        smallint wip_limit
        boolean  is_done_column
    }
    tasks {
        bigint  id PK
        bigint  project_id FK
        bigint  column_id FK "ON DELETE RESTRICT"
        int     task_number "unique per project"
        varchar title
        enum    priority
        bigint  assignee_id FK "ON DELETE SET NULL"
        bigint  reporter_id FK "ON DELETE RESTRICT"
        date    due_date
        decimal board_rank "fractional ordering"
        datetime completed_at
        datetime deleted_at "soft delete"
    }
    task_comments {
        bigint id PK
        bigint task_id FK
        bigint author_id FK
        text   body
        bigint parent_id FK "one-level threads"
    }
    task_labels {
        bigint task_id PK,FK
        bigint label_id PK,FK
    }
    task_watchers {
        bigint task_id PK,FK
        bigint user_id PK,FK
    }

    projects      ||--o{ project_members : "staffed by"
    projects      ||--o{ board_columns   : "configures"
    board_columns ||--o{ tasks           : "holds"
    projects      ||--o{ tasks           : "owns"
    tasks         ||--o{ task_comments   : "discussed in"
    tasks         ||--o{ task_labels     : "tagged by"
    tasks         ||--o{ task_watchers   : "watched by"
    task_comments |o--o{ task_comments   : "replies to"
```

### 1.5 Communication and files

```mermaid
erDiagram
    conversations {
        bigint   id PK
        bigint   workspace_id FK
        enum     type "channel | project | direct"
        bigint   project_id FK
        char     dm_key UK "SHA-256 of sorted user ids"
        datetime last_message_at "denormalised"
    }
    conversation_members {
        bigint conversation_id PK,FK
        bigint user_id PK,FK
        bigint last_read_message_id FK "read receipts"
        enum   notification_level
    }
    messages {
        bigint   id PK
        bigint   conversation_id FK
        bigint   sender_id FK
        text     body "FULLTEXT indexed"
        bigint   parent_id FK "threads"
        datetime deleted_at
    }
    message_reactions {
        bigint  message_id PK,FK
        bigint  user_id PK,FK
        varchar emoji PK "unicode sequence"
    }
    files {
        bigint  id PK
        bigint  workspace_id FK
        bigint  uploader_id FK
        varchar storage_key UK
        varchar original_name
        varchar mime_type "sniffed, not trusted"
        bigint  size_bytes "CHECK > 0"
        char    checksum_sha256
    }
    task_files {
        bigint task_id PK,FK
        bigint file_id PK,FK
    }
    message_files {
        bigint message_id PK,FK
        bigint file_id PK,FK
    }

    conversations ||--o{ conversation_members : "has"
    conversations ||--o{ messages             : "holds"
    messages      ||--o{ message_reactions    : "reacted to"
    messages      ||--o{ message_files        : "attaches"
    messages      |o--o{ messages             : "replies to"
    files         ||--o{ task_files           : "attached to"
    files         ||--o{ message_files        : "attached to"
    tasks         ||--o{ task_files           : "has"
```

### 1.6 Cross-cutting

```mermaid
erDiagram
    notifications {
        bigint   id PK
        bigint   user_id FK "recipient"
        bigint   actor_id FK "NULL for system"
        enum     type "closed set, drives UI"
        varchar  title "denormalised snapshot"
        varchar  body
        enum     entity_type "no FK, link only"
        bigint   entity_id
        datetime read_at
    }
    activities {
        bigint   id PK
        bigint   workspace_id FK
        bigint   project_id FK
        bigint   actor_id FK "ON DELETE SET NULL"
        varchar  verb "open set, e.g. task.created"
        varchar  entity_type
        bigint   entity_id
        longtext metadata "CHECK JSON_VALID"
    }

    users      ||--o{ notifications : "receives"
    users      ||--o{ activities    : "performs"
    workspaces ||--o{ activities    : "scopes"
```

---

## 2. Decisions that shape the model

### 2.1 Roles are per-workspace, not per-user

`workspace_members.role`, never `users.role`.

The same person is an admin of their own workspace and a plain member of a
client's. A global role column makes that inexpressible, and unwinding it later
means migrating every permission check in the codebase. Every authorisation
decision resolves to a lookup on `workspace_members (workspace_id, user_id)` —
which is that table's primary key, so it is a single index seek.

Project membership then narrows workspace access further, letting a contractor
belong to a workspace while seeing exactly one project.

### 2.2 Board columns are rows, not an ENUM

The spec's five columns (Backlog → Done) are seeded rows in `board_columns`.

An `ENUM` on `tasks` would force every team onto one workflow and make "add a QA
column" a schema migration with downtime. Rows cost one join and make the board
configurable. `is_done_column` marks the terminal state explicitly, so analytics
never have to match on the literal string `'Done'` — which breaks the moment a
team renames it to "Shipped".

### 2.3 Fractional ranking for drag-and-drop

`tasks.board_rank DECIMAL(30,15)`.

| Approach           | Cost of one drag                                      | Concurrency                             |
| ------------------ | ----------------------------------------------------- | --------------------------------------- |
| `INT position`     | renumber every row below the drop — dozens of UPDATEs | two simultaneous drags corrupt ordering |
| `DECIMAL` midpoint | **1 UPDATE**                                          | independent rows, no conflict           |
| LexoRank string    | 1 UPDATE, never exhausts                              | harder to read and debug                |

Dropping between ranks 3.0 and 4.0 writes 3.5. Nothing else moves. `DECIMAL(30,15)`
allows roughly 49 successive midpoint insertions between two adjacent values
before precision runs out; a rebalance job respaces a column when gaps get tight.
Jira uses LexoRank for the unbounded version of the same idea — the right call at
much larger scale, unnecessary at ours.

### 2.4 Read receipts as a pointer, not a table

`conversation_members.last_read_message_id`, not a `message_reads` row per
`(message, user)`.

In a 50-person channel, per-message receipts mean 50 INSERTs every time one
message is read — write amplification that would dominate database load, for data
nobody queries. A pointer makes the unread count a bounded range scan on an index
we already have:

```sql
SELECT COUNT(*) FROM messages
WHERE conversation_id = :id AND id > :lastRead AND deleted_at IS NULL;
```

**Given up:** "at what time did Priya read message #4471". No feature needs it.

### 2.5 Polymorphic references — rejected once, accepted once

The same pattern appears twice with opposite verdicts, and the difference is the
whole lesson.

**Rejected for attachments.** A single `attachments` table with
`(attachable_type, attachable_id)` cannot have a foreign key, so the database can
no longer tell whether `attachable_id = 9` points at a real row. Orphans
accumulate silently. Instead: one `files` registry plus `task_files` and
`message_files` join tables, each with real foreign keys.

**Accepted for notifications.** `notifications.entity_type`/`entity_id` carry no
foreign key deliberately. The `title` and `body` are denormalised snapshots of the
text at the moment the event happened, so the row renders correctly even after the
task is renamed or deleted — the same reason an invoice stores the price it sold
at. The polymorphic pair only builds a click-through link, and a dead link on a
deleted task is acceptable.

> Polymorphic associations are not universally wrong. They are wrong when
> referential integrity matters, and fine when the reference is decorative.

### 2.6 ENUM vs VARCHAR, decided per column

| Column                   | Type          | Why                                                                                                                        |
| ------------------------ | ------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `workspace_members.role` | `ENUM`        | Closed set; the app branches on it; a typo must be rejected                                                                |
| `notifications.type`     | `ENUM`        | Frontend switches on it to pick an icon and link — an unknown value renders a blank row                                    |
| `activities.verb`        | `VARCHAR(64)` | Grows with every feature; altering an ENUM on the largest table rebuilds it; timeline degrades gracefully on unknown verbs |

The dividing line: **does adding a value require a code change?** If yes, ENUM.

### 2.7 One deliberate denormalisation

`conversations.last_message_at` duplicates information derivable from `messages`,
breaking 3NF on purpose.

The chat sidebar sorts by recent activity. Deriving that needs
`MAX(messages.created_at)` per conversation — a correlated aggregate over the
largest table in the schema, on every page load. We instead write this column in
the same transaction that inserts a message: one extra indexed write to remove a
repeated expensive read.

Normalisation is the default, not a rule. A denormalised column written in exactly
one place, inside a transaction, has bounded consistency risk.

### 2.8 ON DELETE chosen per relationship

Not a default applied everywhere — each one encodes a business rule.

| Action     | Used for                                             | Rule expressed                                      |
| ---------- | ---------------------------------------------------- | --------------------------------------------------- |
| `CASCADE`  | workspace → members, project → tasks                 | Children have no meaning without the parent         |
| `RESTRICT` | workspace.owner, task.reporter, board_column ← tasks | Refuse the delete; force explicit handling first    |
| `SET NULL` | task.assignee, activity.actor                        | The relationship is optional; losing it is harmless |

`RESTRICT` on `workspaces.owner_id` is a deliberate safety rail: deleting a user
must never silently destroy a workspace and everything in it. The application has
to require ownership transfer first, because the database refuses otherwise.

---

## 3. Index rationale

Every index below exists for a named query. Indexes are not free — each one slows
writes and consumes buffer pool — so an index without a query is a liability.

| Query                 | Index                                            | Why this shape                                                                                                                                              |
| --------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Load a project board  | `tasks (project_id, column_id, board_rank)`      | `WHERE project_id = ? ORDER BY column_id, board_rank` is satisfied by walking the index in order — **no filesort**, which would otherwise dominate the cost |
| My tasks, soonest due | `tasks (assignee_id, due_date)`                  | Equality then range: the textbook composite order                                                                                                           |
| Reminder worker sweep | `tasks (due_date)`                               | Finds tasks due tomorrow without a full scan                                                                                                                |
| Throughput analytics  | `tasks (project_id, completed_at)`               | Range scan per project for cycle-time rollups                                                                                                               |
| Chat scrollback       | `messages (conversation_id, id)`                 | Keyset pagination — see below                                                                                                                               |
| Message search        | `messages FULLTEXT(body)`                        | A real inverted index; `LIKE '%x%'` cannot use any index                                                                                                    |
| Unread badge          | `notifications (user_id, read_at, id)`           | `read_at` second makes `IS NULL` a pure index range; `id` third gives newest-first with no sort                                                             |
| Workspace switcher    | `workspace_members (user_id, workspace_id)`      | **Covering** — both columns are in the index, so the row data is never read                                                                                 |
| Authorisation check   | `workspace_members` PK `(workspace_id, user_id)` | Single seek on the hottest path in the system                                                                                                               |
| Who knows React       | `user_skills (skill_id)`                         | The PK is `(user_id, skill_id)`; `skill_id` is not its leftmost column, so the PK cannot serve this                                                         |

### Keyset pagination, not OFFSET

Chat scrolls backwards. The query is:

```sql
SELECT * FROM messages
WHERE conversation_id = :id AND id < :cursor
ORDER BY id DESC LIMIT 50;
```

`OFFSET 5000` would make the database read and discard 5000 rows on every page, so
cost grows with depth. Worse, if a new message arrives mid-scroll every subsequent
offset shifts, and the user sees a duplicate or misses one. Keyset pagination has
neither problem, and `(conversation_id, id)` answers it by walking backwards from
an exact position.

### The composite index rule

Order columns: **equality first, then range, then sort.** An index on
`(a, b, c)` serves `WHERE a=? AND b=?`, and `WHERE a=?`, but _not_ `WHERE b=?` —
the leftmost-prefix rule. This is why several tables carry a mirrored index on the
reverse column order.

---

## 4. Normalisation

3NF throughout, with the single documented exception in §2.7.

- **1NF** — no repeating groups. Skills are rows in `user_skills`, not a
  comma-separated string. Labels are rows, not `"bug,urgent"`.
- **2NF** — every non-key column depends on the whole key. Junction tables
  (`task_labels`, `user_skills`) carry only the relationship.
- **3NF** — no transitive dependencies. `tasks` stores `assignee_id`, never the
  assignee's name or avatar; those live on `users` and are joined.

`notifications.title` may look like a violation. It is not — it is an
**intentional historical snapshot**, the same category as an invoice line item
storing the price at time of sale rather than joining to the current price.

---

## 5. Known limits and what to do about them

| Limit                                         | Impact                                                         | Planned response                                                                                                                |
| --------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| MariaDB 10.4 reached end of life in June 2024 | No security patches                                            | All DDL is written to the 10.4-compatible subset, so it runs unchanged on 10.5–11.x. Deploy targets MariaDB 11.x                |
| No transactional DDL in MariaDB               | A migration failing mid-file leaves earlier statements applied | Keep migrations small; fix forward with a new migration, never edit an applied one                                              |
| No partial/filtered unique indexes            | "One _pending_ invite per email" cannot be a constraint        | Enforced in the service layer inside a transaction; `workspace_invites (workspace_id, email, accepted_at)` makes the check fast |
| InnoDB FULLTEXT tokenises on whitespace       | No partial-word or CJK matching; 3-character minimum token     | Acceptable for English search. If search becomes a headline feature, move to Meilisearch — not a bigger `LIKE`                  |
| `activities` grows without bound              | Becomes the largest table in the system                        | Range-partition by month and drop or archive old partitions once volume justifies it                                            |
| Soft-deleted rows accumulate                  | Every read path must filter `deleted_at IS NULL`               | Periodic purge job for rows past the retention window                                                                           |

---

## 6. Verified behaviour

The following were confirmed against the live schema rather than assumed:

- 25 tables plus `schema_migrations`; all InnoDB, all `utf8mb4_unicode_ci`
- 53 foreign keys, 6 CHECK constraints, 94 indexes, 1 FULLTEXT index
- Strict mode rejects over-length strings instead of truncating them
- 4-byte ZWJ emoji sequences round-trip byte-exact
- `DATETIME` round-trips as UTC with no timezone shift
- All 6 CHECK constraints reject invalid input
- `RESTRICT` blocks deleting a workspace owner; `CASCADE` cleans up children
- Case-insensitive collation makes `UNIQUE(email)` reject case-variant duplicates
- FULLTEXT returns ranked matches in natural-language and boolean modes

> **Error-handling gotcha found during verification:** mysql2 reports MariaDB
> errno **4025** (`ER_CONSTRAINT_FAILED`) with the _MySQL_ name
> `ER_INNODB_AUTOEXTEND_SIZE_OUT_OF_RANGE`, because its code table is
> MySQL-oriented. Application error handling must therefore match on
> `error.errno`, **never** on `error.code`, for constraint violations.
