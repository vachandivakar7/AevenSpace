"""SQLAlchemy engine, session factory and the declarative base.

Design notes
------------
* **Synchronous SQLAlchemy 2.0.** The route handlers are declared with ``def``
  rather than ``async def``, so FastAPI runs them in its worker threadpool and
  a blocking database call never stalls the event loop. This is deliberate: it
  keeps the dependency list small (no asyncpg/aiomysql), works identically on
  PostgreSQL and MySQL, and scales fine to the traffic a site like this sees.
  Moving to ``AsyncSession`` later touches this module and the handler
  signatures, nothing else.

* **``pool_pre_ping=True``** is the single most important setting when the
  database is not on localhost. Managed PostgreSQL/MySQL instances silently
  drop idle TCP connections; without a pre-ping the first request after a quiet
  spell fails with "server closed the connection unexpectedly".

* **Portable across engines.** The connect arguments are derived from the URL's
  dialect, so the same code runs against PostgreSQL in production, MySQL if you
  prefer it, and SQLite in the test suite.
"""

from __future__ import annotations

import logging
from collections.abc import Iterator
from typing import Any

from sqlalchemy import Engine, create_engine, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.config import Settings, get_settings

logger = logging.getLogger(__name__)


class Base(DeclarativeBase):
    """Declarative base every ORM model inherits from."""


def _engine_kwargs(settings: Settings) -> dict[str, Any]:
    """Engine options appropriate to the configured dialect."""
    url = settings.database_url
    kwargs: dict[str, Any] = {
        "echo": settings.db_echo,
        "future": True,
        # Verify a pooled connection is alive before handing it out.
        "pool_pre_ping": True,
    }

    if url.startswith("sqlite"):
        # SQLite is only used by the test suite and by local smoke runs.
        kwargs["connect_args"] = {"check_same_thread": False}
        # An in-memory database lives inside its connection. SQLAlchemy's
        # default pool hands a *different* connection to each thread, so
        # FastAPI's threadpool would see an empty database while the thread
        # that ran create_all() sees the tables. StaticPool shares the one
        # connection, which is the only arrangement that works.
        # Note "sqlite://" with no path is in-memory too — matching on
        # ":memory:" alone silently misses it.
        database_part = url.partition("://")[2]
        is_in_memory = (
            database_part in {"", "/"}
            or ":memory:" in database_part
            or "mode=memory" in database_part
        )
        if is_in_memory:
            kwargs["poolclass"] = StaticPool
        return kwargs

    kwargs.update(
        pool_size=settings.db_pool_size,
        max_overflow=settings.db_max_overflow,
        pool_recycle=settings.db_pool_recycle_seconds,
        # Don't block a request forever waiting for a free pooled connection.
        pool_timeout=30,
    )

    # Connection timeouts are spelled differently by each driver.
    timeout = settings.db_connect_timeout_seconds
    if url.startswith("postgresql"):
        kwargs["connect_args"] = {"connect_timeout": timeout}
    elif url.startswith("mysql"):
        kwargs["connect_args"] = {"connect_timeout": timeout}

    return kwargs


def _create_engine(settings: Settings) -> Engine:
    """Build the engine. Lazy — no network I/O happens until first use."""
    try:
        return create_engine(settings.database_url, **_engine_kwargs(settings))
    except SQLAlchemyError as exc:  # malformed URL, missing driver package…
        raise RuntimeError(
            f"Could not create the database engine for {settings.safe_database_url}: {exc}"
        ) from exc


_settings = get_settings()

engine: Engine = _create_engine(_settings)

# expire_on_commit=False lets a handler keep reading an ORM object's attributes
# after commit without SQLAlchemy issuing a second SELECT to refresh them.
SessionLocal = sessionmaker(
    bind=engine,
    autoflush=False,
    autocommit=False,
    expire_on_commit=False,
    class_=Session,
)


def get_db() -> Iterator[Session]:
    """FastAPI dependency yielding a request-scoped session.

    The session is always closed and always rolled back on failure, so a failed
    request can never leak a connection or leave a half-open transaction
    holding locks.
    """
    db = SessionLocal()
    try:
        yield db
    except Exception:
        try:
            db.rollback()
        except SQLAlchemyError:  # the connection itself is gone
            logger.warning("Rollback failed; the connection was already broken.", exc_info=True)
        raise
    finally:
        db.close()


def ping() -> bool:
    """Cheapest possible round-trip, for the health check.

    Returns ``False`` instead of raising: an unreachable database is a fact the
    health endpoint reports, not an error it propagates.
    """
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        return True
    except SQLAlchemyError as exc:
        logger.error("Database health check failed: %s", exc)
        return False


def create_all() -> None:
    """Create any missing tables.

    Convenient for local development and for the first deploy. It only ever
    *adds* tables — it will not alter or drop an existing one, so once the
    schema starts changing, use Alembic (see backend/README.md) rather than
    relying on this.
    """
    from app import models  # noqa: F401  — registers the mappers on Base

    logger.info("Creating tables (if missing) on %s", _settings.safe_database_url)
    Base.metadata.create_all(bind=engine)
