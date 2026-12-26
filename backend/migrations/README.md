# Explicit database changes

The application never applies migrations at startup. Use a dedicated operator
connection to the **NextLink PostgreSQL database**, not the LINE database.
The command does not load `.env` or read `NEXTLINK_DATABASE_URL`.

Select a target explicitly with `NEXTLINK_MIGRATION_DATABASE_URL` or the
`--database-url` argument. Keep credentials outside shell history when possible.
For a new, empty database:

```sh
python backend/scripts/migrate.py --bootstrap
```

For a database that already has `init.sql` and `security.sql`:

```sh
python backend/scripts/migrate.py
```

`--bootstrap` explicitly includes the legacy initialization and security files.
Normal upgrades include only numbered SQL files, ordered by filename. The
runner applies all selected pending files in one transaction while holding a
transaction-scoped PostgreSQL advisory lock. `nextlink_schema_migrations` stores
SHA-256 checksums. A repeated run does nothing; changed or missing applied files
stop the upgrade. Do not edit an applied migration: add a new numbered file.
Numbered SQL files must not contain their own `BEGIN` or `COMMIT` statements.

The Friday migration adds nullable `users.role` (`staff` or `admin`) and
`users.is_active` (default `true`). Existing users receive no Friday role.
Only an operator may select accounts to grant access:

```sh
python backend/scripts/grant_friday_access.py --user-id 12 --user-id 34 --role staff
```

The script validates every selected ID before changing any role and preserves
`is_active`. No default account is promoted. Active assigned staff and admins
share Friday business data. Every protected API rejects inactive accounts,
including previously issued sessions. Deploy the schema before this backend
release; an older schema returns a readable 503 instead of granting access.

Friday foreign keys restrict deletion of referenced companies, people, users,
and activities, preserving historical provenance. Use cancellation and status
changes through the application instead of deleting business history.

`20261019_001_friday_followups.sql` adds notes, immutable note-version snapshots,
assigned tasks and audit detail. Upgrade an existing F1 database with the normal
runner; do not bootstrap it again or edit the previous SQL files. Existing
activities, revisions, audit snapshots and mutation receipts are preserved.
The regression suite exercises this upgrade with existing F1 data.

`20261207_001_drop_graph_outbox.sql` drops `graph_outbox`. Neo4j is no longer
used, so the graph write queue that `init.sql` still creates has no reader or
writer. `init.sql` itself is left unchanged because its checksum is recorded.

The main branch's elective module also requires `electives.sql`, which remains
a separate legacy migration and is not included by the numbered Friday runner.
Follow the elective module's setup instructions for that schema. Applying only
the Friday migrations does not establish elective production readiness.

Regression tests require `TEST_DATABASE_URL` and `NEXTLINK_DATABASE_URL` pointing
to the same disposable loopback database named `nextlink_security_test*`, with
`PYTHON_DOTENV_DISABLED=1`. The test suite must never target an application or
LINE database. Schema, checksum, rollback, concurrency, authorization, and
existing session tests run with:

```sh
python -m pytest backend/tests/test_friday_migrations.py backend/tests/test_auth_security.py -q
```

`20261211_001_ai_agent.sql` prepares the AI agent (คุณขวัญใจ, `ai/`):
pg_trgm name-search indexes, read-only views in schema `ai`, the login role
`ai_reader` (only those views, read-only, 5 s statement timeout, 5 connections),
and new `chat_threads` / `chat_histories` tables. **It drops the old
`chat_histories` table and its rows.** The role is created without a password;
after migrating, set one from the same operator connection:

```sh
python backend/scripts/setup_ai_reader.py
```

The script reads `AI_READER_PASSWORD` from the environment or `backend/.env`,
or generates one and appends it to `backend/.env`. It never prints the password.
The backend connects as `ai_reader` with that password (`core/db.py::ai_db`).
`pg_trgm` must live in schema `public` (the default for `CREATE EXTENSION`),
because `ai/services/tools.py` calls `public.word_similarity`.

`20261211_001_ai_agent.sql` is safe to run again on a database where it was
already applied by hand (psql): it only drops the *old* `chat_histories`
(without `thread_id`), so existing conversations are kept.

`ai.people` unions employees and contacts (`person_type` `employee` /
`contact`), so the agent's `search_person` finds both; the base tables stay
separate.
