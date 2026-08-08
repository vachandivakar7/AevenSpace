"""Live collaboration — the websocket hub.

Clients subscribe to a page and receive every change other people make to it,
so two people editing the same document see each other's work without polling.

What this is
------------
A **server-authoritative broadcast**. Each mutation is committed by the writer
and then fanned out to everyone else watching that page. It is enough for the
collaboration people actually notice — text appearing, checkboxes ticking,
blocks moving, presence — and it inherits the permission model for free,
because every event originates from a request that already passed its checks.

What this is not
----------------
It is **not** a CRDT or OT engine. Two people typing into the *same block* at
the same moment still resolve last-write-wins, with the ``version`` field
turning the collision into a visible 409 rather than silent data loss. Editing
different blocks — the overwhelmingly common case — is conflict-free. Merging
concurrent edits *within* one block needs a CRDT (Yjs/Automerge) on both ends;
the event stream here is the transport such a layer would sit on.

Scaling limit, stated plainly
-----------------------------
Subscriptions live in this process's memory. With more than one worker, two
users on different workers will not see each other. That is fine for a single
container and wrong the moment you scale out; the fix is to replace
``_broadcast_local`` with a Redis pub/sub fan-out, which is a change to this
file alone. ``uvicorn --workers N`` is therefore unsafe for realtime until
that lands — the README says so too.
"""

from __future__ import annotations

import asyncio
import logging
from collections import defaultdict
from datetime import datetime
from typing import Any

from fastapi import WebSocket
from starlette.websockets import WebSocketState

logger = logging.getLogger(__name__)

#: Refuse to queue more than this per connection. A client that stops reading
#: must not be able to make the server buffer without bound.
MAX_QUEUED_MESSAGES = 100


class Connection:
    """One subscriber: a socket, who is on it, and what they are watching."""

    __slots__ = ("websocket", "user_id", "display_name", "page_id", "_queue", "_task")

    def __init__(self, websocket: WebSocket, user_id: str, display_name: str, page_id: str):
        self.websocket = websocket
        self.user_id = user_id
        self.display_name = display_name
        self.page_id = page_id
        self._queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=MAX_QUEUED_MESSAGES)
        self._task: asyncio.Task | None = None

    async def send(self, message: dict[str, Any]) -> None:
        """Queue a message. Drops it rather than blocking if the client is
        not keeping up — one slow reader must not stall the broadcast."""
        try:
            self._queue.put_nowait(message)
        except asyncio.QueueFull:
            logger.warning(
                "Dropping realtime message for user %s: queue full (slow client).", self.user_id
            )

    async def pump(self) -> None:
        """Drain the queue to the socket until cancelled."""
        try:
            while True:
                message = await self._queue.get()
                if self.websocket.client_state is not WebSocketState.CONNECTED:
                    return
                await self.websocket.send_json(message)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001 — a dead socket is routine
            logger.debug("Realtime send failed for user %s: %s", self.user_id, exc)


class RealtimeHub:
    """Tracks who is watching which page and fans events out."""

    def __init__(self) -> None:
        self._by_page: dict[str, set[Connection]] = defaultdict(set)
        # Guards the registry against interleaved connect/disconnect. Everything
        # here runs on one event loop, but `await` inside a mutation is exactly
        # where a set can be modified underneath an iteration.
        self._lock = asyncio.Lock()

    async def connect(self, connection: Connection) -> None:
        async with self._lock:
            self._by_page[connection.page_id].add(connection)
        connection._task = asyncio.create_task(connection.pump())

        await self.broadcast(
            connection.page_id,
            {
                "type": "presence.joined",
                "page_id": connection.page_id,
                "user_id": connection.user_id,
                "display_name": connection.display_name,
            },
            # Not to the joiner: they already know, and the "connected" message
            # they receive carries the full viewer list. Sending it back would
            # also put an unexpected frame ahead of their first real response.
            exclude_user=connection.user_id,
        )

    async def disconnect(self, connection: Connection) -> None:
        async with self._lock:
            watchers = self._by_page.get(connection.page_id)
            if watchers is not None:
                watchers.discard(connection)
                if not watchers:
                    # Don't leak an empty set per page ever opened.
                    self._by_page.pop(connection.page_id, None)

        if connection._task is not None:
            connection._task.cancel()

        await self.broadcast(
            connection.page_id,
            {
                "type": "presence.left",
                "page_id": connection.page_id,
                "user_id": connection.user_id,
            },
        )

    async def broadcast(
        self, page_id: str, message: dict[str, Any], *, exclude_user: str | None = None
    ) -> int:
        """Send to everyone watching a page. Returns how many were notified."""
        async with self._lock:
            watchers = list(self._by_page.get(page_id, ()))

        sent = 0
        for connection in watchers:
            if exclude_user is not None and connection.user_id == exclude_user:
                # The originator already applied this locally; echoing it back
                # makes their cursor jump.
                continue
            await connection.send(message)
            sent += 1
        return sent

    async def viewers(self, page_id: str) -> list[dict[str, str]]:
        """Who is currently on a page, for the avatar stack."""
        async with self._lock:
            watchers = list(self._by_page.get(page_id, ()))
        seen: dict[str, dict[str, str]] = {}
        for connection in watchers:
            seen[connection.user_id] = {
                "user_id": connection.user_id,
                "display_name": connection.display_name,
            }
        return list(seen.values())

    @property
    def connection_count(self) -> int:
        return sum(len(watchers) for watchers in self._by_page.values())


#: Process-wide hub. See the scaling note at the top of this module.
hub = RealtimeHub()


def serialise_event(
    event_type: str,
    *,
    page_id: str,
    actor_id: str,
    block: dict[str, Any] | None = None,
    block_id: str | None = None,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Build the JSON envelope subscribers receive."""
    payload: dict[str, Any] = {
        "type": event_type,
        "page_id": page_id,
        "actor_id": actor_id,
        "at": datetime.now().astimezone().isoformat(),
    }
    if block_id is not None:
        payload["block_id"] = block_id
    if block is not None:
        payload["block"] = block
    if extra:
        payload.update(extra)
    return payload


async def publish(
    event_type: str,
    *,
    page_id: str,
    actor_id: str,
    block: dict[str, Any] | None = None,
    block_id: str | None = None,
    extra: dict[str, Any] | None = None,
) -> None:
    """Fan an event out to a page's subscribers.

    Never raises: a broken websocket must not fail the HTTP request that
    triggered it. The write is already committed by this point — the user's
    edit succeeded whether or not anyone was listening.
    """
    try:
        await hub.broadcast(
            page_id,
            serialise_event(
                event_type,
                page_id=page_id,
                actor_id=actor_id,
                block=block,
                block_id=block_id,
                extra=extra,
            ),
            exclude_user=actor_id,
        )
    except Exception:  # noqa: BLE001
        logger.exception("Realtime broadcast failed for page %s", page_id)
