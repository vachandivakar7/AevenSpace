"""Tests for the task endpoints: auth, validation and persistence.

Tasks moved from a shared API key to per-user authentication, so ownership
comes from the access token rather than a body field. The isolation tests for
that live in test_tenancy.py.
"""

from __future__ import annotations

from datetime import datetime

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Task, TaskPriority, TaskStatus
from tests.conftest import Account

VALID_TASK = {
    "title": "Finish AP Bio lab report",
    "description": "Sections 3 and 4, plus the graph.",
    "priority": "high",
    "due_at": "2026-05-01T23:59:00Z",
}


# ── authentication ───────────────────────────────────────────────────────────


def test_create_rejects_an_unauthenticated_request(client: TestClient) -> None:
    response = client.post("/api/tasks", json=VALID_TASK)

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "unauthorized"
    assert "WWW-Authenticate" in response.headers


def test_create_rejects_a_garbage_token(client: TestClient) -> None:
    response = client.post(
        "/api/tasks", json=VALID_TASK, headers={"Authorization": "Bearer nonsense"}
    )
    assert response.status_code == 401


# ── happy path ───────────────────────────────────────────────────────────────


def test_create_persists_the_task(
    client: TestClient, account: Account, db_session: Session
) -> None:
    response = client.post("/api/tasks", json=VALID_TASK, headers=account.headers)

    assert response.status_code == 201
    body = response.json()
    assert body["success"] is True

    created = body["data"]
    assert created["id"] > 0
    assert created["title"] == VALID_TASK["title"]
    assert created["status"] == "todo"  # default applied
    assert created["priority"] == "high"
    assert created["completed_at"] is None
    assert created["created_at"]

    # …and it is actually in the database, not just echoed back.
    row = db_session.execute(select(Task).where(Task.id == created["id"])).scalar_one()
    assert row.title == VALID_TASK["title"]
    # Ownership came from the access token, not from anything the client sent.
    assert row.owner_id == account.user_id
    assert row.status is TaskStatus.TODO
    assert row.priority is TaskPriority.HIGH


def test_create_with_status_done_sets_completed_at(
    client: TestClient, account: Account
) -> None:
    response = client.post(
        "/api/tasks", json={**VALID_TASK, "status": "done"}, headers=account.headers
    )

    assert response.status_code == 201
    assert response.json()["data"]["completed_at"] is not None


def test_naive_due_at_is_stored_as_utc(
    client: TestClient, account: Account
) -> None:
    response = client.post(
        "/api/tasks",
        json={**VALID_TASK, "due_at": "2026-05-01T23:59:00"},
        headers=account.headers,
    )

    assert response.status_code == 201
    assert response.json()["data"]["due_at"].startswith("2026-05-01T23:59:00")


def test_timestamps_are_offset_aware_on_the_wire(
    client: TestClient, account: Account
) -> None:
    """SQLite and MySQL return naive datetimes; the API must not.

    Without TaskRead.ensure_utc_on_output the client receives
    '2026-05-01T23:59:00' and renders it in the browser's local zone.
    """
    created = client.post("/api/tasks", json=VALID_TASK, headers=account.headers).json()["data"]

    for field in ("due_at", "created_at", "updated_at"):
        value = created[field]
        assert value.endswith("Z") or "+00:00" in value, f"{field} lost its offset: {value}"
        # Parseable as an aware datetime by any client.
        assert datetime.fromisoformat(value.replace("Z", "+00:00")).tzinfo is not None


# ── validation ───────────────────────────────────────────────────────────────


def test_missing_required_field_is_a_422(
    client: TestClient, account: Account
) -> None:
    response = client.post("/api/tasks", json={"priority": "high"}, headers=account.headers)

    assert response.status_code == 422
    body = response.json()
    assert body["error"]["code"] == "validation_error"
    assert any("title" in detail["field"] for detail in body["error"]["details"])


def test_blank_title_is_rejected(client: TestClient, account: Account) -> None:
    response = client.post(
        "/api/tasks", json={**VALID_TASK, "title": "   "}, headers=account.headers
    )
    assert response.status_code == 422


def test_overlong_title_is_rejected(client: TestClient, account: Account) -> None:
    response = client.post(
        "/api/tasks", json={**VALID_TASK, "title": "x" * 201}, headers=account.headers
    )
    assert response.status_code == 422


def test_unknown_field_is_rejected(client: TestClient, account: Account) -> None:
    """extra='forbid' — a typo'd field fails loudly instead of being dropped."""
    response = client.post(
        "/api/tasks", json={**VALID_TASK, "prioritee": "high"}, headers=account.headers
    )
    assert response.status_code == 422


def test_invalid_enum_value_is_rejected(
    client: TestClient, account: Account
) -> None:
    response = client.post(
        "/api/tasks", json={**VALID_TASK, "status": "kinda-done"}, headers=account.headers
    )
    assert response.status_code == 422


def test_client_cannot_set_the_id(client: TestClient, account: Account) -> None:
    response = client.post(
        "/api/tasks", json={**VALID_TASK, "id": 9999}, headers=account.headers
    )
    assert response.status_code == 422


# ── reads ────────────────────────────────────────────────────────────────────


def test_list_is_paginated_and_filterable(
    client: TestClient, account: Account
) -> None:
    for index in range(3):
        client.post(
            "/api/tasks",
            json={**VALID_TASK, "title": f"Task {index}"},
            headers=account.headers,
        )

    response = client.get("/api/tasks", params={"limit": 2}, headers=account.headers)

    assert response.status_code == 200
    body = response.json()
    assert body["total"] == 3  # total ignores the page size…
    assert len(body["items"]) == 2  # …items respects it


def test_list_filters_by_status(client: TestClient, account: Account) -> None:
    client.post("/api/tasks", json=VALID_TASK, headers=account.headers)
    client.post("/api/tasks", json={**VALID_TASK, "status": "done"}, headers=account.headers)

    response = client.get("/api/tasks", params={"status": "done"}, headers=account.headers)

    assert response.status_code == 200
    assert response.json()["total"] == 1


def test_list_rejects_an_oversized_limit(
    client: TestClient, account: Account
) -> None:
    response = client.get("/api/tasks", params={"limit": 5000}, headers=account.headers)
    assert response.status_code == 422


def test_get_one_task(client: TestClient, account: Account) -> None:
    created = client.post("/api/tasks", json=VALID_TASK, headers=account.headers).json()

    response = client.get(f"/api/tasks/{created['data']['id']}", headers=account.headers)

    assert response.status_code == 200
    assert response.json()["title"] == VALID_TASK["title"]


def test_get_missing_task_is_a_404(client: TestClient, account: Account) -> None:
    response = client.get("/api/tasks/424242", headers=account.headers)

    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"
