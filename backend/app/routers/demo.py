"""Serves the demo client.

Same-origin on purpose: the page is served by this app, so it needs no CORS
entry and the websocket URL is derived from ``location.host``. Opening the
file over ``file://`` would send an ``Origin: null`` that no sane allow-list
accepts.

Off by default in production — it is a harness for exercising the API, not a
customer-facing surface.
"""

from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, HTTPException, status
from fastapi.responses import HTMLResponse

router = APIRouter(tags=["demo"], include_in_schema=False)

DEMO_FILE = Path(__file__).resolve().parent.parent / "demo" / "index.html"


@router.get("/demo", response_class=HTMLResponse)
def demo_client() -> HTMLResponse:
    try:
        return HTMLResponse(DEMO_FILE.read_text(encoding="utf-8"))
    except OSError as exc:  # pragma: no cover — only if the file is missing
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND, detail="Demo client is not installed."
        ) from exc
