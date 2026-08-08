"""Tenancy isolation and role enforcement.

If any single test file in this suite matters, it is this one. Every other bug
is a bug; a hole here is one customer reading another's documents.
"""

from __future__ import annotations

from fastapi.testclient import TestClient

from tests.conftest import Account, make_block


def test_a_stranger_cannot_read_your_workspace(
    client: TestClient, account: Account, other_account: Account
) -> None:
    response = client.get(
        f"/api/workspaces/{account.workspace_id}", headers=other_account.headers
    )
    # 404, not 403 — a 403 confirms the workspace exists, which is enough to
    # enumerate other tenants by walking ids.
    assert response.status_code == 404


def test_a_stranger_cannot_read_your_page(
    client: TestClient, account: Account, other_account: Account, page: dict
) -> None:
    response = client.get(f"/api/pages/{page['id']}", headers=other_account.headers)
    assert response.status_code == 404


def test_a_stranger_cannot_write_to_your_page(
    client: TestClient, account: Account, other_account: Account, page: dict
) -> None:
    response = client.post(
        f"/api/pages/{page['id']}/blocks",
        json={"type": "paragraph", "content": {"rich_text": [{"text": "injected"}]}},
        headers=other_account.headers,
    )
    assert response.status_code == 404


def test_a_stranger_cannot_edit_your_block(
    client: TestClient, account: Account, other_account: Account, page: dict
) -> None:
    block = make_block(client, account, page["id"], "Mine")

    # Even naming their own workspace in the path must not reach another
    # tenant's block: the query filters on both id and workspace.
    response = client.patch(
        f"/api/workspaces/{other_account.workspace_id}/blocks/{block['id']}",
        json={"type": "paragraph", "content": {"rich_text": [{"text": "hijacked"}]}},
        headers=other_account.headers,
    )
    assert response.status_code == 404

    unchanged = client.get(f"/api/pages/{page['id']}", headers=account.headers).json()
    assert unchanged["blocks"][0]["content"]["rich_text"][0]["text"] == "Mine"


def test_a_stranger_cannot_search_your_workspace(
    client: TestClient, account: Account, other_account: Account, page: dict
) -> None:
    make_block(client, account, page["id"], "confidential revenue numbers")
    response = client.get(
        f"/api/workspaces/{account.workspace_id}/search",
        params={"q": "confidential"},
        headers=other_account.headers,
    )
    assert response.status_code == 404


def test_search_does_not_leak_across_workspaces(
    client: TestClient, account: Account, other_account: Account, page: dict
) -> None:
    make_block(client, account, page["id"], "confidential revenue numbers")

    response = client.get(
        f"/api/workspaces/{other_account.workspace_id}/search",
        params={"q": "confidential"},
        headers=other_account.headers,
    )
    assert response.status_code == 200
    assert response.json()["total"] == 0


def test_tasks_are_scoped_to_their_owner(
    client: TestClient, account: Account, other_account: Account
) -> None:
    """Ownership comes from the token; there is no body field to override it."""
    created = client.post(
        "/api/tasks", json={"title": "Mine alone"}, headers=account.headers
    )
    assert created.status_code == 201
    task_id = created.json()["data"]["id"]

    assert client.get(f"/api/tasks/{task_id}", headers=other_account.headers).status_code == 404
    assert client.get("/api/tasks", headers=other_account.headers).json()["total"] == 0
    assert client.get("/api/tasks", headers=account.headers).json()["total"] == 1


def test_a_task_cannot_be_created_for_someone_else(
    client: TestClient, account: Account, other_account: Account
) -> None:
    response = client.post(
        "/api/tasks",
        json={"title": "Planted", "owner_id": other_account.user_id},
        headers=account.headers,
    )
    # extra="forbid" — the field is gone, and naming it is an error rather than
    # something quietly ignored.
    assert response.status_code == 422


# ── roles ────────────────────────────────────────────────────────────────────


def _add_member(client: TestClient, owner: Account, email: str, role: str) -> dict:
    response = client.post(
        f"/api/workspaces/{owner.workspace_id}/members",
        json={"email": email, "role": role},
        headers=owner.headers,
    )
    assert response.status_code == 201, response.text
    return response.json()


def test_a_guest_can_read_but_not_write(
    client: TestClient, account: Account, other_account: Account, page: dict
) -> None:
    _add_member(client, account, other_account.email, "guest")
    make_block(client, account, page["id"], "Visible to guests")

    assert client.get(f"/api/pages/{page['id']}", headers=other_account.headers).status_code == 200

    write = client.post(
        f"/api/pages/{page['id']}/blocks",
        json={"type": "paragraph", "content": {"rich_text": [{"text": "nope"}]}},
        headers=other_account.headers,
    )
    # 403 here, not 404: membership is established, so nothing is leaked by
    # admitting the page exists.
    assert write.status_code == 403


def test_a_member_can_write(
    client: TestClient, account: Account, other_account: Account, page: dict
) -> None:
    _add_member(client, account, other_account.email, "member")
    response = client.post(
        f"/api/pages/{page['id']}/blocks",
        json={"type": "paragraph", "content": {"rich_text": [{"text": "collaborating"}]}},
        headers=other_account.headers,
    )
    assert response.status_code == 201


def test_a_member_cannot_manage_members(
    client: TestClient, account: Account, other_account: Account
) -> None:
    _add_member(client, account, other_account.email, "member")
    third = client.post(
        "/api/auth/signup",
        json={
            "email": "third@example.com",
            "password": "correct-horse-battery-staple",
            "display_name": "Third",
        },
    ).json()

    response = client.post(
        f"/api/workspaces/{account.workspace_id}/members",
        json={"email": "third@example.com", "role": "member"},
        headers=other_account.headers,
    )
    assert response.status_code == 403


def test_an_admin_cannot_promote_itself_to_owner(
    client: TestClient, account: Account, other_account: Account
) -> None:
    """Otherwise 'admin' is really 'owner' with an extra step."""
    membership = _add_member(client, account, other_account.email, "admin")

    response = client.patch(
        f"/api/workspaces/{account.workspace_id}/members/{membership['id']}",
        json={"role": "owner"},
        headers=other_account.headers,
    )
    assert response.status_code == 403


def test_the_last_owner_cannot_be_demoted(client: TestClient, account: Account) -> None:
    """A workspace with no owner can never be administered again."""
    members = client.get(
        f"/api/workspaces/{account.workspace_id}/members", headers=account.headers
    ).json()
    owner_membership = next(m for m in members if m["role"] == "owner")

    response = client.patch(
        f"/api/workspaces/{account.workspace_id}/members/{owner_membership['id']}",
        json={"role": "member"},
        headers=account.headers,
    )
    assert response.status_code == 409


def test_the_last_owner_cannot_leave(client: TestClient, account: Account) -> None:
    members = client.get(
        f"/api/workspaces/{account.workspace_id}/members", headers=account.headers
    ).json()
    owner_membership = next(m for m in members if m["role"] == "owner")

    response = client.delete(
        f"/api/workspaces/{account.workspace_id}/members/{owner_membership['id']}",
        headers=account.headers,
    )
    assert response.status_code == 409


def test_only_an_owner_can_delete_a_workspace(
    client: TestClient, account: Account, other_account: Account
) -> None:
    _add_member(client, account, other_account.email, "admin")
    response = client.delete(
        f"/api/workspaces/{account.workspace_id}", headers=other_account.headers
    )
    assert response.status_code == 403


def test_a_removed_member_loses_access_immediately(
    client: TestClient, account: Account, other_account: Account, page: dict
) -> None:
    membership = _add_member(client, account, other_account.email, "member")
    assert client.get(f"/api/pages/{page['id']}", headers=other_account.headers).status_code == 200

    client.delete(
        f"/api/workspaces/{account.workspace_id}/members/{membership['id']}",
        headers=account.headers,
    )

    # The access token is still valid and unexpired — authorisation is checked
    # per request, not baked into the token.
    assert client.get(f"/api/pages/{page['id']}", headers=other_account.headers).status_code == 404
