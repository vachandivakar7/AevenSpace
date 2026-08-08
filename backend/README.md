# AevenSpace

A collaborative document workspace — the Notion model, built properly: pages
are ordered trees of blocks, shared across a workspace with roles, edited live
by several people at once.

FastAPI + SQLAlchemy on PostgreSQL or MySQL. 122 tests. Every credential comes
from the environment.

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env      # set DATABASE_URL and JWT_SECRET
python -m scripts.init_db
uvicorn app.main:app --reload
```

Then open <http://localhost:8000> — a working editor. API docs at `/docs`.

---

## The model

Everything is a **block**. A paragraph, a heading, a to-do, a toggle and an
image differ only in `type` and the shape of their `content`; they share
identity, ordering, nesting and permissions. A page is an ordered tree of them,
and pages nest inside pages to form the sidebar.

```
workspace
├── members (owner / admin / member / guest)
└── pages ──────────── nest into the sidebar tree
    └── blocks ─────── nest into the document tree
        └── blocks
```

Three decisions carry most of the weight:

**Order is a string, not an integer.** Dragging block #500 to position #2 with
integer ordering rewrites 498 rows. Here each block holds a *fractional index*
(`app/core/ranking.py`) and a new one is generated strictly between its
neighbours, so any insert or move writes exactly one row:

```
before:  I0000000 I0000001 I0000002 I0000003 I0000004 I0000005 I0000006
move last to front ↓
after:   HZZZZZZZ I0000000 I0000001 I0000002 I0000003 I0000004 I0000005
         ^^^^^^^^ the only row written; the rest are byte-identical
```

The key has a fixed-width integer part and an optional fraction. The integer
part is why appending — typing at the end of a document, the commonest
operation there is — never lengthens the key. A fraction-only scheme walks
toward `"ZZZ…"` and grows a character every few appends; 500 blocks would
produce 100-character ranks.

**Loading a page is one query.** `page_id` is denormalised onto every block, so
a whole document comes back as one indexed read and is assembled into a tree in
memory — no recursive CTE, no N+1, no depth limit. The recursion is spent only
where it is genuinely needed: subtree deletes, cross-page moves, and the cycle
check that stops a block being dropped inside its own descendant.

**Tenancy is checked per request, not baked into the token.** Removing someone
from a workspace revokes their access immediately, even though their access
token is still valid and unexpired.

## What works

| | |
| --- | --- |
| **Accounts** | Signup, login, `/me`, profile, password change |
| **Sessions** | JWT access + refresh, rotation, replay detection, revoke-one / revoke-all |
| **Workspaces** | Create, rename, members, four roles, leave, delete |
| **Pages** | Sidebar tree, nesting, move, archive, trash, restore, permanent delete |
| **Blocks** | 19 types, nesting, fractional ordering, move across pages, atomic batches |
| **Collaboration** | Websocket per page — live blocks, presence, cursors |
| **Search** | Titles and block text, scoped to a workspace, deduplicated |
| **Comments** | Threaded, anchored to a page or a block, resolvable |
| **Tasks** | A standalone per-user to-do list, separate from the block tree |

41 endpoints. `GET /api/health` and the auth routes are public; everything else
needs `Authorization: Bearer <token>`.

## Layout

```
backend/
├── app/
│   ├── main.py              app factory, middleware order, lifespan
│   ├── config.py            environment -> validated, frozen Settings
│   ├── database.py          engine, session factory, get_db
│   ├── deps.py              current_user -> workspace -> page dependency chain
│   ├── errors.py            one JSON error envelope for every failure
│   ├── realtime.py          websocket hub and broadcast
│   ├── core/
│   │   ├── ranking.py       fractional indexing
│   │   ├── passwords.py     scrypt hashing
│   │   ├── tokens.py        JWT access/refresh
│   │   └── permissions.py   the role rules, in one place
│   ├── models/              the schema: users, workspaces, pages, blocks, …
│   ├── schemas/             request/response contracts, per-block-type validation
│   ├── services/            all the logic and all the SQL
│   ├── routers/             HTTP surface, one module per resource
│   └── demo/index.html      the editor
├── scripts/init_db.py
└── tests/                   122 tests, in-memory SQLite, no setup needed
```

Routers deal in HTTP; services deal in the domain. Query logic is unit-testable
without an HTTP client, and a route never leaves a transaction open.

## The editor at `/demo`

Served same-origin by the app itself, so it needs no CORS entry and the
websocket URL comes from `location.host`.

Type `# ` for a heading, `- ` for a bullet, `[] ` for a checkbox, `> ` for a
quote, ` ``` ` for code, `--- ` for a divider. Enter makes a new block, Tab
nests it under the one above, Backspace on an empty block removes it. Open the
same page in two browsers and watch the edits land.

**It is a demo harness, not the finished product UI.** It uses one
contenteditable per block — simple, and enough to prove the model — rather than
a document-wide editing surface with its own selection model. It has no
drag-and-drop, no slash menu, no inline formatting toolbar. Set `ENABLE_DEMO=false`
to switch it off; it is off by default when `APP_ENV=production`.

## Configuration

Everything is an environment variable — `.env.example` is the commented list.
`.env` is git-ignored; in production set real environment variables instead of
shipping the file.

Settings are validated once at startup and the process **refuses to boot** on a
configuration that would be unsafe:

- `DATABASE_URL` missing
- `APP_ENV=production` with no `JWT_SECRET`, or one under 32 characters
- `CORS_ORIGINS=*` in production
- `CORS_ORIGINS=*` together with `CORS_ALLOW_CREDENTIALS=true`

A `postgres://` or `mysql://` URL pasted straight from a provider's dashboard
is normalised to the right SQLAlchemy driver. Passwords are redacted from logs.

## Security

- **Passwords** — scrypt from the standard library (memory-hard, so GPU attacks
  are expensive), self-describing parameters, and transparent rehashing when
  they are raised.
- **Login** — identical response for a wrong password and a nonexistent
  account, and a dummy hash computed for the missing case so timing does not
  leak it either. Throttled per address *and* per account.
- **Tokens** — the `type` claim is checked, so a long-lived refresh token
  cannot be used as an access token. Refresh tokens rotate on use; presenting a
  revoked one revokes every session for that user, because replay means it
  leaked.
- **Tenancy** — a workspace you are not in returns **404, never 403**. A 403
  confirms the resource exists, which is enough to enumerate other tenants.
- **Roles** — an admin cannot promote itself to owner, and the last owner
  cannot be demoted or leave; a workspace with no owner can never be
  administered again.
- **Stored XSS** — `javascript:` and `data:` URLs are rejected in block links,
  image URLs and avatars. These render in every collaborator's document, so the
  blast radius is the whole workspace.
- **Concurrency** — `version` on pages and blocks. A stale write is a 409 the
  client can merge, not a silent overwrite.
- **Responses** — SQL, driver messages and stack traces stay in the logs;
  clients get a generic message and a request id that correlates to them.

## Known limits

Stated plainly, because each one has a real threshold:

- **Realtime is single-process.** Subscriptions live in this process's memory,
  so `uvicorn --workers N` breaks it: two users on different workers will not
  see each other. The fix is a Redis pub/sub fan-out inside `realtime.py`, and
  nothing outside that file changes. **Run one worker until then.**
- **Concurrent edits to the same block are last-write-wins.** Different blocks
  are conflict-free, and `version` turns a same-block collision into a visible
  409 rather than data loss. Merging concurrent edits *within* one block needs a
  CRDT (Yjs, Automerge) on both ends; the event stream here is the transport
  such a layer would sit on.
- **Search scans.** `LIKE '%term%'` cannot use a B-tree index — fine for
  thousands of blocks, wrong for millions. The upgrade is a `tsvector` + GIN
  index on PostgreSQL or `FULLTEXT` on MySQL, behind the same function
  signature.
- **Login throttling is per-process**, like the realtime hub. It stops a script
  hammering one instance; a distributed attempt needs Redis.
- **Page permissions are workspace-wide.** Notion can share a single page with
  one person; here, access to a workspace is access to its pages.
- **No email.** Inviting someone requires them to have signed up already.
- **No file uploads.** Images take a URL; object storage is not wired up.

## Production

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 1
```

One worker, for the realtime reason above. Total database connections is
`(DB_POOL_SIZE + DB_MAX_OVERFLOW) × workers` — keep it under your plan's limit.
`pool_pre_ping` is on, which is what prevents the "server closed the connection
unexpectedly" error on the first request after an idle period.

Point the platform's health check at `/api/health`: it returns 503 when the
database is unreachable, so a broken instance leaves the rotation instead of
serving errors.

Handlers are `def`, not `async def`, so FastAPI runs them in its threadpool and
blocking database calls never stall the event loop. The websocket endpoint is
`async` and offloads its one database lookup with `asyncio.to_thread`.

## Migrations

`AUTO_CREATE_TABLES=true` and `scripts/init_db.py` only ever *add* tables — they
will not alter an existing one to match a changed model. Once the schema starts
evolving, add Alembic:

```bash
pip install alembic
alembic init migrations          # point env.py at app.database:Base.metadata
alembic revision --autogenerate -m "add blocks.tags"
alembic upgrade head
```

and set `AUTO_CREATE_TABLES=false`.

## Tests

```bash
pip install -r requirements-dev.txt
pytest
```

No database and no configuration needed — the suite runs on in-memory SQLite.

| File | Covers |
| --- | --- |
| `test_ranking.py` | Fractional indexing, including randomised insert sequences |
| `test_auth.py` | Signup, login, rotation, replay, throttling |
| `test_tenancy.py` | Cross-workspace isolation and every role rule |
| `test_blocks.py` | Tree, ordering, moves, cycles, concurrency, validation |
| `test_pages.py` | Sidebar, nesting, trash, restore, search |
| `test_realtime.py` | Websocket auth, broadcast, presence |
| `test_tasks.py` | The standalone to-do list |
| `test_health.py` | Health check and CORS |

## Where this sits next to Notion

Present: the block model, nesting, ordering, workspaces and roles, live
collaboration, search, trash, comments.

Absent: databases/tables with views and filters (the feature Notion is really
sold on), templates, page-level sharing and public links, file uploads, an
offline-first client, and a real editing surface with drag-and-drop and a slash
menu. The backend is shaped so those are additions rather than rewrites — a new
block type is a code change with no migration, because `content` is schemaless
and enums are stored as `VARCHAR` + `CHECK`.
