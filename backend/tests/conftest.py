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
TEST_JWT_SECRET = "test-secret-that-is-long-enough-to-pass-validation"

os.environ.update(
    APP_ENV="development",
    APP_NAME="AevenSpace API (test)",
    DATABASE_URL="sqlite://",  # in-memory
    API_KEYS=f"{TEST_API_KEY},second-rotation-key",
    JWT_SECRET=TEST_JWT_SECRET,
    CORS_ORIGINS="https://aevenspace.com,http://localhost:8080",
    CORS_ALLOW_CREDENTIALS="false",
    ALLOWED_HOSTS="*",
    AUTO_CREATE_TABLES="false",
    LOG_LEVEL="WARNING",
    ENABLE_DOCS="true",
    SIGNUPS_OPEN="true",
)

from fastapi.testclient import TestClient  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app import models  # noqa: E402,F401 — registers the mappers
from app.database import Base, SessionLocal, engine  # noqa: E402
from app.main import create_app  # noqa: E402


@pytest.fixture(autouse=True)
def _fresh_schema() -> Iterator[None]:
    """Rebuild the schema around every test, so no test depends on another."""
    Base.metadata.create_all(bind=engine)
    yield
    Base.metadata.drop_all(bind=engine)


@pytest.fixture(autouse=True)
def _reset_throttles() -> None:
    """Clear the login throttle between tests.

    It is per-process module state, so without this the eleventh test that
    logs in gets a 429 from the tenth test's attempts.
    """
    from app.routers.auth import _attempts

    _attempts.clear()


@pytest.fixture
def client() -> Iterator[TestClient]:
    """A client with the app's lifespan run (startup/shutdown included)."""
    with TestClient(create_app()) as test_client:
        yield test_client


@pytest.fixture
def db_session() -> Iterator[Session]:
    """Direct session, for asserting on rows the API wrote."""
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()


# ── account helpers ──────────────────────────────────────────────────────────


class Account:
    """A signed-up user, their workspace, and a ready-made auth header."""

    def __init__(self, client: TestClient, payload: dict, tokens: dict):
        self.client = client
        self.email = payload["email"]
        self.password = payload["password"]
        self.user_id = tokens["user"]["id"]
        self.access_token = tokens["access_token"]
        self.refresh_token = tokens["refresh_token"]

        workspaces = client.get("/api/workspaces", headers=self.headers).json()
        self.workspace_id = workspaces[0]["id"]

    @property
    def headers(self) -> dict[str, str]:
        return {"Authorization": f"Bearer {self.access_token}"}


def signup(client: TestClient, email: str, **overrides) -> Account:
    payload = {
        "email": email,
        "password": "correct-horse-battery-staple",
        "display_name": email.split("@")[0].title(),
        "workspace_name": "Test Workspace",
        **overrides,
    }
    response = client.post("/api/auth/signup", json=payload)
    assert response.status_code == 201, response.text
    return Account(client, payload, response.json())


@pytest.fixture
def account(client: TestClient) -> Account:
    return signup(client, "alex@example.com")


@pytest.fixture
def other_account(client: TestClient) -> Account:
    """A second user in a *different* workspace — the tenancy-isolation probe."""
    return signup(client, "sam@example.com")


@pytest.fixture
def page(client: TestClient, account: Account) -> dict:
    response = client.post(
        f"/api/workspaces/{account.workspace_id}/pages",
        json={"title": "Product roadmap", "icon": "🗺️"},
        headers=account.headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def make_block(client: TestClient, account: Account, page_id: str, text: str, **overrides) -> dict:
    body = {
        "type": "paragraph",
        "content": {"rich_text": [{"text": text}]},
        **overrides,
    }
    response = client.post(
        f"/api/pages/{page_id}/blocks", json=body, headers=account.headers
    )
    assert response.status_code == 201, response.text
    return response.json()
