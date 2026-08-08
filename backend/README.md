# AevenSpace Backend

A FastAPI service with SQLAlchemy on PostgreSQL or MySQL. Small, typed, and
configured entirely from the environment.

> **How this fits the existing site.** `aevenspace.com` is a static Eleventy
> build on Vercel, with Firebase Auth + Firestore and a handful of JS
> serverless functions under `/api`. This backend is a **separate deployable**
> — it does not run on Vercel's static build and does not replace Firestore.
> Deploy it to a host that runs a long-lived process (Render, Railway, Fly.io,
> Cloud Run) and point the frontend at its URL. `owner_id` is deliberately the
> Firebase Auth uid the frontend already holds, so the two stacks line up
> without a shared users table.

---

## Layout

```
backend/
├── app/
│   ├── main.py            FastAPI factory, middleware order, lifespan
│   ├── config.py          environment -> validated, frozen Settings
│   ├── database.py        engine, session factory, get_db dependency
│   ├── models.py          SQLAlchemy ORM models (the schema)
│   ├── schemas.py         Pydantic request/response contracts
│   ├── crud.py            all SQL lives here
│   ├── security.py        X-API-Key dependency
│   ├── errors.py          one JSON error envelope for every failure
│   ├── logging_config.py  plain logs locally, JSON in production
│   └── routers/
│       ├── health.py      GET /api/health          (public)
│       └── tasks.py       /api/tasks               (API key required)
├── scripts/init_db.py     create the schema
├── tests/                 24 tests, in-memory SQLite
├── requirements.txt
└── .env.example           copy to .env and fill in
```

## Quickstart

```bash
cd backend
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt

cp .env.example .env          # then edit DATABASE_URL and API_KEYS
python -c "import secrets; print(secrets.token_urlsafe(32))"   # generate a key

python -m scripts.init_db     # create the tables
uvicorn app.main:app --reload --port 8000
```

Interactive docs: <http://localhost:8000/docs> · <http://localhost:8000/redoc>

Run the tests (no database or configuration needed — they use in-memory SQLite):

```bash
pip install -r requirements-dev.txt
pytest
```

## Endpoints

| Method | Path              | Auth      | Purpose                                            |
| ------ | ----------------- | --------- | -------------------------------------------------- |
| GET    | `/api/health`     | public    | Liveness + database connectivity. 503 when degraded |
| POST   | `/api/tasks`      | `X-API-Key` | Validate and persist one task, returns 201         |
| GET    | `/api/tasks`      | `X-API-Key` | Paginated list, filter by `owner_id` and `status`  |
| GET    | `/api/tasks/{id}` | `X-API-Key` | One task, 404 if absent                            |

```bash
curl -X POST http://localhost:8000/api/tasks \
  -H "Content-Type: application/json" \
  -H "X-API-Key: $API_KEY" \
  -d '{
        "owner_id": "K3nQ8yZt1aRcV0pLmXsE",
        "title": "Finish AP Bio lab report",
        "priority": "high",
        "due_at": "2026-05-01T23:59:00Z"
      }'
```

```json
{
  "success": true,
  "message": "Task created.",
  "data": {
    "id": 1,
    "owner_id": "K3nQ8yZt1aRcV0pLmXsE",
    "title": "Finish AP Bio lab report",
    "description": null,
    "status": "todo",
    "priority": "high",
    "due_at": "2026-05-01T23:59:00Z",
    "completed_at": null,
    "created_at": "2026-08-08T17:20:55.628421Z",
    "updated_at": "2026-08-08T17:20:55.628426Z"
  }
}
```

Every failure — 401, 404, 409, 422, 500, 503 — comes back in one shape, so the
frontend needs a single error handler:

```json
{
  "success": false,
  "error": {
    "code": "validation_error",
    "message": "The request failed validation.",
    "request_id": "9f1c7a2e-6b41-4d0a-9f2e-3c5b8d1a7e40",
    "details": [{ "field": "body.title", "message": "String should have at least 1 character" }]
  }
}
```

`request_id` is echoed in the `X-Request-ID` response header and appears on
every log line for that request. Send your own `X-Request-ID` and it is used
instead, so a trace spans frontend and backend.

## Sample table

`tasks`, defined in `app/models.py`:

| Column         | Type                       | Notes                                     |
| -------------- | -------------------------- | ----------------------------------------- |
| `id`           | BIGINT, PK, autoincrement  | `INTEGER` on SQLite                       |
| `owner_id`     | VARCHAR(128), indexed      | Firebase Auth uid                         |
| `title`        | VARCHAR(200), NOT NULL     | CHECK: not blank                          |
| `description`  | TEXT, nullable             |                                           |
| `status`       | VARCHAR(20) + CHECK        | `todo` \| `in_progress` \| `done` \| `archived` |
| `priority`     | VARCHAR(20) + CHECK        | `low` \| `medium` \| `high`               |
| `due_at`       | TIMESTAMPTZ, nullable      | UTC                                       |
| `completed_at` | TIMESTAMPTZ, nullable      | set automatically when status is `done`   |
| `created_at`   | TIMESTAMPTZ, NOT NULL      |                                           |
| `updated_at`   | TIMESTAMPTZ, NOT NULL      | refreshed on update                       |

Indexes `(owner_id, status)` and `(owner_id, due_at)` cover the two queries the
API actually issues.

Enums are stored as `VARCHAR` + `CHECK` rather than native PostgreSQL enums, so
adding a status later is a code change rather than a DDL migration. All
timestamps are written in UTC; `TaskRead` re-attaches the UTC offset on the way
out, because MySQL and SQLite have no timezone-aware column type and would
otherwise return an ambiguous naive timestamp.

## Configuration

Every setting is an environment variable — see `.env.example` for the full,
commented list. `.env` is git-ignored; in production set real environment
variables rather than shipping the file.

Settings are validated once at startup and the process **refuses to start** on
a configuration that would be unsafe:

- `DATABASE_URL` missing
- `APP_ENV=production` with no `API_KEYS` (every write would 503)
- `CORS_ORIGINS=*` in production
- `CORS_ORIGINS=*` together with `CORS_ALLOW_CREDENTIALS=true`

A `postgres://` or `mysql://` URL pasted straight from a provider's dashboard is
normalised to the right SQLAlchemy driver automatically. Passwords are redacted
from every log line.

## Security notes

- **API key** in the `X-API-Key` header, compared with
  `secrets.compare_digest` so the check is constant-time. Multiple comma-separated
  keys are supported specifically so you can rotate: add the new key, migrate
  clients, drop the old one. Missing configuration fails **closed**.
- **CORS** is an explicit origin allow-list with `allow_origin_regex` available
  for preview deployments. The middleware is outermost, so even a 500 carries
  the `Access-Control-Allow-Origin` header — otherwise the browser reports an
  opaque network error and the real status code never reaches your code.
- **TrustedHostMiddleware** rejects unexpected `Host` headers when
  `ALLOWED_HOSTS` is set.
- **No internals in responses.** SQL, driver messages and stack traces are
  logged server-side; clients get a generic message plus the request id.
- **Bounded pagination** — `limit` is capped at 100 server-side regardless of
  what the client asks for.
- Clients cannot set `id`, `created_at` or `updated_at`: they are absent from
  `TaskCreate`, and `extra="forbid"` turns any unexpected field into a 422.

## Production

```bash
uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 4
```

Total database connections is
`(DB_POOL_SIZE + DB_MAX_OVERFLOW) × workers` — keep that under your plan's
connection limit. `pool_pre_ping` is on, which is what prevents the "server
closed the connection unexpectedly" error on the first request after an idle
period.

Point your platform's health check at `/api/health`; it returns 503 when the
database is unreachable, so a broken instance is taken out of rotation instead
of serving errors.

Route handlers are `def`, not `async def`, so FastAPI runs them in its
threadpool and blocking database calls never stall the event loop. Switching to
`AsyncSession` later touches `database.py` and the handler signatures, nothing
else.

## Migrations

`AUTO_CREATE_TABLES=true` and `scripts/init_db.py` only ever *add* tables — they
will not alter an existing one to match a changed model. Once the schema starts
evolving, add Alembic:

```bash
pip install alembic
alembic init migrations           # point env.py at app.database:Base.metadata
alembic revision --autogenerate -m "add tasks.tags"
alembic upgrade head
```

and set `AUTO_CREATE_TABLES=false`.
