"""Live collaboration over the websocket.

TestClient's websocket support runs the real ASGI app, so these exercise the
actual auth path, the actual hub and the actual broadcast — not a mock.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from tests.conftest import Account, make_block, signup


def _url(page_id: str, token: str) -> str:
    return f"/api/ws/pages/{page_id}?token={token}"


def test_a_valid_token_connects(client: TestClient, account: Account, page: dict) -> None:
    with client.websocket_connect(_url(page["id"], account.access_token)) as socket:
        hello = socket.receive_json()
        assert hello["type"] == "connected"
        assert hello["page_id"] == page["id"]
        assert hello["user_id"] == account.user_id


def test_a_missing_token_is_refused(client: TestClient, page: dict) -> None:
    with pytest.raises((WebSocketDisconnect, Exception)):
        with client.websocket_connect(f"/api/ws/pages/{page['id']}"):
            pass


def test_a_garbage_token_is_refused(client: TestClient, page: dict) -> None:
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(_url(page["id"], "not-a-real-token")) as socket:
            socket.receive_json()


def test_a_refresh_token_cannot_open_a_socket(
    client: TestClient, account: Account, page: dict
) -> None:
    """The websocket checks the token type like every other entry point."""
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(_url(page["id"], account.refresh_token)) as socket:
            socket.receive_json()


def test_a_stranger_cannot_watch_your_page(
    client: TestClient, account: Account, other_account: Account, page: dict
) -> None:
    """The socket must not be a way around the permission model."""
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(_url(page["id"], other_account.access_token)) as socket:
            socket.receive_json()


def test_ping_gets_a_pong(client: TestClient, account: Account, page: dict) -> None:
    with client.websocket_connect(_url(page["id"], account.access_token)) as socket:
        socket.receive_json()  # connected
        socket.send_json({"type": "ping"})
        assert socket.receive_json()["type"] == "pong"


def test_an_unrecognised_message_is_ignored(
    client: TestClient, account: Account, page: dict
) -> None:
    """An unknown message must never become an action."""
    with client.websocket_connect(_url(page["id"], account.access_token)) as socket:
        socket.receive_json()
        socket.send_json({"type": "DELETE_EVERYTHING", "page_id": page["id"]})
        socket.send_json({"type": "ping"})
        # The next thing we get is the pong: the unknown message did nothing.
        assert socket.receive_json()["type"] == "pong"


def test_a_watcher_receives_another_users_edit(
    client: TestClient, account: Account, page: dict
) -> None:
    """The whole point: two people on one document see each other's work."""
    collaborator = signup(client, "collab@example.com")
    client.post(
        f"/api/workspaces/{account.workspace_id}/members",
        json={"email": collaborator.email, "role": "member"},
        headers=account.headers,
    )

    with client.websocket_connect(_url(page["id"], collaborator.access_token)) as socket:
        assert socket.receive_json()["type"] == "connected"

        make_block(client, account, page["id"], "Typed by someone else")

        event = socket.receive_json()
        while event["type"].startswith("presence."):
            event = socket.receive_json()

        assert event["type"] == "block.created"
        assert event["actor_id"] == account.user_id
        assert event["block"]["content"]["rich_text"][0]["text"] == "Typed by someone else"


def test_an_editor_does_not_receive_its_own_event(
    client: TestClient, account: Account, page: dict
) -> None:
    """Echoing a change back to its author makes their cursor jump."""
    with client.websocket_connect(_url(page["id"], account.access_token)) as socket:
        socket.receive_json()  # connected

        make_block(client, account, page["id"], "My own edit")

        socket.send_json({"type": "ping"})
        assert socket.receive_json()["type"] == "pong"


def test_a_deletion_is_broadcast(client: TestClient, account: Account, page: dict) -> None:
    collaborator = signup(client, "watcher@example.com")
    client.post(
        f"/api/workspaces/{account.workspace_id}/members",
        json={"email": collaborator.email, "role": "guest"},
        headers=account.headers,
    )
    block = make_block(client, account, page["id"], "Doomed")

    with client.websocket_connect(_url(page["id"], collaborator.access_token)) as socket:
        socket.receive_json()

        client.delete(
            f"/api/workspaces/{account.workspace_id}/blocks/{block['id']}",
            headers=account.headers,
        )

        event = socket.receive_json()
        while event["type"].startswith("presence."):
            event = socket.receive_json()

        assert event["type"] == "block.deleted"
        assert event["block_id"] == block["id"]


def test_presence_announces_who_is_watching(
    client: TestClient, account: Account, page: dict
) -> None:
    collaborator = signup(client, "present@example.com")
    client.post(
        f"/api/workspaces/{account.workspace_id}/members",
        json={"email": collaborator.email, "role": "member"},
        headers=account.headers,
    )

    with client.websocket_connect(_url(page["id"], account.access_token)) as first:
        first.receive_json()

        with client.websocket_connect(_url(page["id"], collaborator.access_token)) as second:
            assert second.receive_json()["type"] == "connected"

            joined = first.receive_json()
            assert joined["type"] == "presence.joined"
            assert joined["user_id"] == collaborator.user_id
