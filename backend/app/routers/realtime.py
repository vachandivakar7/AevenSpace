"""The collaboration websocket.

    ws://host/api/ws/pages/{page_id}?token=<access token>

The token travels as a query parameter because browsers give no way to set
headers on a ``WebSocket`` constructor. That has a real cost — query strings
land in access logs and proxy logs — which is why access tokens are short-lived
and why the alternative (a single-use ticket minted over HTTP and exchanged
here) is the right upgrade if this ever carries anything sensitive.

Everything below is deliberately read-only over the socket. Mutations go
through the HTTP API, which is where validation, permissions and transactions
already live; duplicating them for a second transport is how the two drift
apart and one of them ends up missing a check.
"""

from __future__ import annotations

import asyncio
import logging

from fastapi import APIRouter, Query, WebSocket, WebSocketDisconnect, status
from sqlalchemy import select

from app.core import tokens
from app.database import SessionLocal
from app.models import Page, User
from app.realtime import Connection, hub
from app.services import workspace_service

logger = logging.getLogger(__name__)

router = APIRouter(tags=["realtime"])

#: Close an idle socket rather than holding a connection for a tab someone
#: abandoned three days ago.
IDLE_TIMEOUT_SECONDS = 300


def _authorise(token: str, page_id: str) -> tuple[User, Page] | None:
    """Resolve the token and confirm the caller may read this page.

    Runs in a short-lived session of its own: a websocket lives for minutes or
    hours, and holding a pooled database connection open for its whole lifetime
    would exhaust the pool with a handful of readers.
    """
    try:
        payload = tokens.decode_token(token, expected_type="access")
    except tokens.TokenError as exc:
        logger.debug("Websocket auth rejected: %s", exc)
        return None

    with SessionLocal() as db:
        user = db.execute(
            select(User).where(User.id == payload.user_id, User.deleted_at.is_(None))
        ).scalar_one_or_none()
        if user is None or not user.is_active:
            return None

        page = db.execute(
            select(Page).where(Page.id == page_id, Page.deleted_at.is_(None))
        ).scalar_one_or_none()
        if page is None:
            return None

        # Same tenancy check the HTTP routes make. Skipping it here would make
        # the websocket a way around the permission model.
        if workspace_service.get_membership(db, page.workspace_id, user.id) is None:
            return None

        db.expunge(user)
        db.expunge(page)
        return user, page


@router.websocket("/ws/pages/{page_id}")
async def page_socket(
    websocket: WebSocket,
    page_id: str,
    token: str = Query(..., description="A valid access token."),
) -> None:
    """Subscribe to a page's live changes."""
    authorised = await asyncio.to_thread(_authorise, token, page_id)
    if authorised is None:
        # 1008 = policy violation. Closing before accepting means an
        # unauthorised client never gets an open socket at all.
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION)
        return

    user, page = authorised
    await websocket.accept()

    connection = Connection(
        websocket=websocket, user_id=user.id, display_name=user.display_name, page_id=page.id
    )
    await hub.connect(connection)

    try:
        await websocket.send_json(
            {
                "type": "connected",
                "page_id": page.id,
                "user_id": user.id,
                "viewers": await hub.viewers(page.id),
            }
        )

        while True:
            # Only two client messages are honoured: a keepalive and a cursor
            # position. Anything else is ignored rather than dispatched — an
            # unrecognised message must never become an action.
            try:
                message = await asyncio.wait_for(
                    websocket.receive_json(), timeout=IDLE_TIMEOUT_SECONDS
                )
            except asyncio.TimeoutError:
                logger.debug("Closing idle websocket for user %s", user.id)
                break
            except ValueError:
                continue  # not JSON; ignore rather than disconnect

            kind = message.get("type") if isinstance(message, dict) else None

            if kind == "ping":
                await websocket.send_json({"type": "pong"})
            elif kind == "cursor":
                await hub.broadcast(
                    page.id,
                    {
                        "type": "presence.cursor",
                        "page_id": page.id,
                        "user_id": user.id,
                        "display_name": user.display_name,
                        "block_id": str(message.get("block_id"))[:36]
                        if message.get("block_id")
                        else None,
                    },
                    exclude_user=user.id,
                )

    except WebSocketDisconnect:
        pass
    except Exception:  # noqa: BLE001
        logger.exception("Websocket error for user %s on page %s", user.id, page.id)
    finally:
        await hub.disconnect(connection)
