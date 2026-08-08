"""Test fixtures.

The suite runs against an in-memory SQLite database and never touches the
configured one. The environment is set *before* ``app`` is imported, because
``app.database`` builds its engine at import time.
"""

from __future__ import annotations

import os
from collections.abc import Iterator

import pytest

TEST_API_KEY = "test-key-do-not-use-in-production"

os.environ.update(
    APP_ENV="development",
    APP_NAME="AevenSpace API (test)",
    DATABASE_URL="sqlite://",  # in-memory
    API_KEYS=f"{TEST_API_KEY},second-rotation-key",
    CORS_ORIGINS="https://aevenspace.com,http://localhost:8080",
    CORS_ALLOW_CREDENTIALS="false",
    ALLOWED_HOSTS="*",
    AUTO_CREATE_TABLES="false",
    LOG_LEVEL="WARNING",
    ENABLE_DOCS="true",
)

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.database import Base, SessionLocal, engine  # noqa: E402
from app.main import create_app  # noqa: E402
from app import models  # noqa: E402,F401 — registers the mappers


@pytest.fixture(autouse=True)
def _fresh_schema() -> Iterator[None]:
    """Rebuild the schema around every test, so no test depends on another."""
    Base.metadata.create_all(bind=engine)
    yield
    Base.metadata.drop_all(bind=engine)


@pytest.fixture
def client() -> Iterator[TestClient]:
    """A client with the app's lifespan run (startup/shutdown included)."""
    with TestClient(create_app()) as test_client:
        yield test_client


@pytest.fixture
def auth_headers() -> dict[str, str]:
    return {"X-API-Key": TEST_API_KEY}


@pytest.fixture
def db_session() -> Iterator[Session]:
    """Direct session, for asserting on rows the API wrote."""
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
