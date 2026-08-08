"""Application entrypoint — builds and configures the FastAPI app.

Run it in development with:

    uvicorn app.main:app --reload --port 8000

and in production with a process manager supervising:

    uvicorn app.main:app --host 0.0.0.0 --port 8000 --workers 4

Interactive documentation is generated from the type hints and Pydantic models
and served at ``/docs`` (Swagger UI) and ``/redoc``.
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from collections.abc import AsyncIterator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import RedirectResponse
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.config import Settings, get_settings
from app.database import create_all, engine, ping
from app.errors import REQUEST_ID_HEADER, RequestContextMiddleware, register_exception_handlers
from app.logging_config import configure_logging
from app.routers import (
    auth,
    blocks,
    comments,
    demo,
    health,
    pages,
    realtime,
    search,
    tasks,
    workspaces,
)

logger = logging.getLogger(__name__)

API_PREFIX = "/api"


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Startup and shutdown.

    Startup optionally creates missing tables and always probes the database,
    so a bad ``DATABASE_URL`` shows up in the deploy log rather than in the
    first user's request. The probe *warns* instead of aborting: a backend that
    starts and reports itself degraded is more useful than one that crash-loops
    while the database finishes booting.
    """
    settings = get_settings()
    logger.info(
        "Starting %s v%s (env=%s, database=%s)",
        settings.app_name,
        settings.app_version,
        settings.app_env,
        settings.safe_database_url,
    )

    if settings.auto_create_tables:
        try:
            create_all()
        except Exception:  # noqa: BLE001 — startup must report, not vanish
            logger.exception("AUTO_CREATE_TABLES was set but table creation failed.")

    if ping():
        logger.info("Database connection verified.")
    else:
        logger.warning("Database unreachable at startup; /api/health will report 'degraded'.")

    try:
        yield
    finally:
        # Return pooled connections politely rather than letting the process
        # exit drop them, which shows up as errors in the database's log.
        engine.dispose()
        logger.info("Shutdown complete; connection pool disposed.")


def create_app(settings: Settings | None = None) -> FastAPI:
    """Application factory.

    A factory rather than a module-level app so tests can build an isolated
    instance with their own settings.
    """
    settings = settings or get_settings()
    configure_logging(level=settings.log_level, json_output=settings.is_production)

    app = FastAPI(
        title=settings.app_name,
        version=settings.app_version,
        description=(
            "A collaborative document workspace.\n\n"
            "**Everything is a block.** A page is an ordered tree of blocks — "
            "paragraphs, headings, to-dos, toggles, images — and blocks nest "
            "inside each other. Pages nest inside pages to form the sidebar.\n\n"
            "**Authentication.** `POST /api/auth/signup` or `/login` returns an "
            "access token; send it as `Authorization: Bearer <token>`. Only "
            "`GET /api/health` and the auth endpoints are public.\n\n"
            "**Live collaboration.** Subscribe to `ws://…/api/ws/pages/{page_id}"
            "?token=…` to receive other people's edits as they happen."
        ),
        lifespan=lifespan,
        # Docs can be switched off per environment; they are on by default.
        docs_url="/docs" if settings.enable_docs else None,
        redoc_url="/redoc" if settings.enable_docs else None,
        openapi_url="/openapi.json" if settings.enable_docs else None,
    )

    _configure_middleware(app, settings)
    register_exception_handlers(app)

    # Order is presentational only — FastAPI matches on the fully-qualified
    # path, so no route here shadows another. It sets the section order in /docs.
    app.include_router(health.router, prefix=API_PREFIX)
    app.include_router(auth.router, prefix=API_PREFIX)
    app.include_router(workspaces.router, prefix=API_PREFIX)
    app.include_router(pages.router, prefix=API_PREFIX)
    app.include_router(blocks.router, prefix=API_PREFIX)
    app.include_router(comments.router, prefix=API_PREFIX)
    app.include_router(search.router, prefix=API_PREFIX)
    app.include_router(tasks.router, prefix=API_PREFIX)
    app.include_router(realtime.router, prefix=API_PREFIX)
    if settings.enable_demo:
        app.include_router(demo.router)

    @app.get("/", include_in_schema=False)
    def root() -> RedirectResponse:
        """Send a browser hitting the bare host somewhere useful."""
        if settings.enable_demo:
            return RedirectResponse(url="/demo")
        return RedirectResponse(url="/docs" if settings.enable_docs else f"{API_PREFIX}/health")

    return app


def _configure_middleware(app: FastAPI, settings: Settings) -> None:
    """Install middleware.

    Order is significant and counter-intuitive: Starlette wraps each new
    middleware *around* the previous ones, so the **last** one added is the
    outermost and runs first. The intended request path is

        CORS -> TrustedHost -> RequestContext -> router

    which is why they are added in the reverse of that order. CORS being
    outermost is what guarantees that even a 500 or a rejected host carries the
    ``Access-Control-Allow-Origin`` header — without it the browser reports a
    generic network failure and the real status code never reaches the frontend.
    """
    app.add_middleware(RequestContextMiddleware)

    # Rejects requests whose Host header isn't ours, which blocks host-header
    # poisoning and stops the service answering on an attacker's domain.
    if settings.allowed_hosts and settings.allowed_hosts != ("*",):
        app.add_middleware(TrustedHostMiddleware, allowed_hosts=list(settings.allowed_hosts))

    app.add_middleware(
        CORSMiddleware,
        # Exact origins, e.g. https://aevenspace.com — never "*" in production
        # (config.py refuses that combination outright).
        allow_origins=list(settings.cors_origins),
        # Optional escape hatch for wildcard subdomains and preview deploys,
        # e.g. r"https://.*\.vercel\.app$"
        allow_origin_regex=settings.cors_origin_regex,
        # Only enable with an explicit origin list; cookies cross-origin need it.
        allow_credentials=settings.cors_allow_credentials,
        allow_methods=["GET", "POST", "PATCH", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "X-API-Key", REQUEST_ID_HEADER],
        # Without this the frontend's JS cannot read the header off the response.
        expose_headers=[REQUEST_ID_HEADER],
        # Cache the preflight so a burst of writes isn't doubled by OPTIONS.
        max_age=600,
    )


# The ASGI application uvicorn/gunicorn import: `app.main:app`
app = create_app()


if __name__ == "__main__":  # pragma: no cover — convenience for local runs
    import uvicorn

    _settings = get_settings()
    uvicorn.run(
        "app.main:app",
        host="0.0.0.0",  # noqa: S104 — bind all interfaces; the container maps the port
        port=8000,
        reload=not _settings.is_production,
        log_config=None,  # keep configure_logging()'s handlers
    )
