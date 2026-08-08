"""Authentication: signup, login, tokens, rotation and revocation."""

from __future__ import annotations

from fastapi.testclient import TestClient

from tests.conftest import Account, signup


def test_signup_creates_a_user_and_a_workspace(client: TestClient) -> None:
    response = client.post(
        "/api/auth/signup",
        json={
            "email": "new@example.com",
            "password": "correct-horse-battery-staple",
            "display_name": "New Person",
            "workspace_name": "Acme",
        },
    )

    assert response.status_code == 201
    body = response.json()
    assert body["access_token"] and body["refresh_token"]
    assert body["user"]["email"] == "new@example.com"
    # The point of creating a workspace at signup: nowhere to land otherwise.
    workspaces = client.get(
        "/api/workspaces", headers={"Authorization": f"Bearer {body['access_token']}"}
    ).json()
    assert len(workspaces) == 1
    assert workspaces[0]["name"] == "Acme"
    assert workspaces[0]["role"] == "owner"


def test_signup_never_returns_the_password_hash(client: TestClient, account: Account) -> None:
    response = client.get("/api/auth/me", headers=account.headers)
    assert "password" not in response.text.lower()


def test_duplicate_email_is_rejected_case_insensitively(client: TestClient) -> None:
    signup(client, "dup@example.com")
    response = client.post(
        "/api/auth/signup",
        json={
            "email": "DUP@Example.COM",
            "password": "correct-horse-battery-staple",
            "display_name": "Impostor",
        },
    )
    # Without a normalised column these are two accounts, which is an
    # account-takeover vector rather than a cosmetic problem.
    assert response.status_code == 409


def test_weak_passwords_are_rejected(client: TestClient) -> None:
    for password in ("short", "password123", "aaaaaaaaaa"):
        response = client.post(
            "/api/auth/signup",
            json={"email": f"{password}@example.com", "password": password, "display_name": "X"},
        )
        assert response.status_code == 422, password


def test_login_succeeds_and_is_case_insensitive(client: TestClient, account: Account) -> None:
    response = client.post(
        "/api/auth/login", json={"email": "ALEX@example.com", "password": account.password}
    )
    assert response.status_code == 200
    assert response.json()["user"]["id"] == account.user_id


def test_wrong_password_and_unknown_account_are_indistinguishable(
    client: TestClient, account: Account
) -> None:
    """Otherwise the login form is an account-enumeration oracle."""
    wrong = client.post(
        "/api/auth/login", json={"email": account.email, "password": "wrong-password-here"}
    )
    missing = client.post(
        "/api/auth/login", json={"email": "nobody@example.com", "password": "wrong-password-here"}
    )

    assert wrong.status_code == missing.status_code == 401
    assert wrong.json()["error"]["message"] == missing.json()["error"]["message"]


def test_protected_routes_require_a_token(client: TestClient) -> None:
    assert client.get("/api/workspaces").status_code == 401
    assert client.get("/api/auth/me").status_code == 401


def test_a_garbage_token_is_rejected(client: TestClient) -> None:
    response = client.get("/api/auth/me", headers={"Authorization": "Bearer not.a.token"})
    assert response.status_code == 401


def test_a_refresh_token_cannot_be_used_as_an_access_token(
    client: TestClient, account: Account
) -> None:
    """The ``type`` claim is checked.

    Without that check a refresh token — long-lived by design — would work as
    a credential everywhere, defeating the short access-token expiry entirely.
    """
    response = client.get(
        "/api/auth/me", headers={"Authorization": f"Bearer {account.refresh_token}"}
    )
    assert response.status_code == 401


def test_refresh_rotates_the_token(client: TestClient, account: Account) -> None:
    response = client.post("/api/auth/refresh", json={"refresh_token": account.refresh_token})
    assert response.status_code == 200
    rotated = response.json()
    assert rotated["refresh_token"] != account.refresh_token

    # The old one is now dead.
    replay = client.post("/api/auth/refresh", json={"refresh_token": account.refresh_token})
    assert replay.status_code == 401


def test_replaying_a_used_refresh_token_kills_every_session(
    client: TestClient, account: Account
) -> None:
    """Replay means the token leaked. Revoking only that one leaves the thief
    with whatever else they took."""
    rotated = client.post(
        "/api/auth/refresh", json={"refresh_token": account.refresh_token}
    ).json()

    # Attacker replays the original.
    client.post("/api/auth/refresh", json={"refresh_token": account.refresh_token})

    # The legitimate user's newly-issued token is revoked too.
    response = client.post("/api/auth/refresh", json={"refresh_token": rotated["refresh_token"]})
    assert response.status_code == 401


def test_logout_revokes_the_session(client: TestClient, account: Account) -> None:
    assert (
        client.post("/api/auth/logout", json={"refresh_token": account.refresh_token}).status_code
        == 204
    )
    assert (
        client.post("/api/auth/refresh", json={"refresh_token": account.refresh_token}).status_code
        == 401
    )


def test_changing_the_password_revokes_every_session(
    client: TestClient, account: Account
) -> None:
    response = client.post(
        "/api/auth/change-password",
        json={"current_password": account.password, "new_password": "a-different-long-password"},
        headers=account.headers,
    )
    assert response.status_code == 204

    # A password change usually means "someone may have my old one" — leaving
    # existing refresh tokens alive would leave the attacker signed in.
    assert (
        client.post("/api/auth/refresh", json={"refresh_token": account.refresh_token}).status_code
        == 401
    )
    assert (
        client.post(
            "/api/auth/login", json={"email": account.email, "password": "a-different-long-password"}
        ).status_code
        == 200
    )


def test_change_password_requires_the_current_one(client: TestClient, account: Account) -> None:
    response = client.post(
        "/api/auth/change-password",
        json={"current_password": "not-it", "new_password": "a-different-long-password"},
        headers=account.headers,
    )
    assert response.status_code == 401


def test_repeated_failed_logins_are_throttled(client: TestClient, account: Account) -> None:
    statuses = [
        client.post(
            "/api/auth/login", json={"email": account.email, "password": f"wrong-{index}"}
        ).status_code
        for index in range(12)
    ]
    assert 429 in statuses, "credential stuffing was not throttled"


def test_avatar_url_rejects_javascript_urls(client: TestClient, account: Account) -> None:
    """This string lands in an <img src> for every collaborator."""
    response = client.patch(
        "/api/auth/me",
        json={"avatar_url": "javascript:alert(document.cookie)"},
        headers=account.headers,
    )
    assert response.status_code == 422


def test_signup_seeds_a_starter_page(client: TestClient) -> None:
    """A new account lands on a real document, not an empty state."""
    account = signup(client, "fresh@example.com")

    pages = client.get(
        f"/api/workspaces/{account.workspace_id}/pages", headers=account.headers
    ).json()
    assert len(pages) == 1
    assert pages[0]["title"] == "Getting started"

    document = client.get(f"/api/pages/{pages[0]['id']}", headers=account.headers).json()
    assert len(document["blocks"]) >= 5
    assert document["blocks"][0]["type"] == "heading_1"
    # Ordered as written, not reversed.
    assert "Welcome" in document["blocks"][0]["content"]["rich_text"][0]["text"]
