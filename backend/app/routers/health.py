"""Public health check.

Deliberately unauthenticated: uptime monitors, load balancers and container
orchestrators need to reach it without holding a credential, and it discloses
nothing an attacker can use — no hostnames, no versions of dependencies, no
connection strings.

It reports 200 with ``status: "ok"`` when the database answers, and 503 with
``status: "degraded"`` when it does not. Returning 200 unconditionally is the
common mistake: the platform then keeps routing traffic to an instance that
cannot serve a single real request.
"""

from __future__ import annotations

import time
from datetime import datetime, timezone

from fastapi import APIRouter, Response, status

from app.config import get_settings
from app.database import ping
from app.schemas import HealthResponse

router = APIRouter(tags=["system"])

# Process start time, captured at import.
_STARTED_AT = time.monotonic()


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Service health",
    description=(
        "Liveness and database connectivity. Returns 200 when the service can "
        "reach its database and 503 when it cannot."
    ),
    responses={
        status.HTTP_503_SERVICE_UNAVAILABLE: {
            "model": HealthResponse,
            "description": (
                "The service is running but its database is unreachable. The body "
                "is the same shape, with status='degraded'."
            ),
        }
    },
)
def health_check(response: Response) -> HealthResponse:
    settings = get_settings()
    database_ok = ping()

    if not database_ok:
        response.status_code = status.HTTP_503_SERVICE_UNAVAILABLE

    return HealthResponse(
        status="ok" if database_ok else "degraded",
        service=settings.app_name,
        version=settings.app_version,
        environment=settings.app_env,
        database="connected" if database_ok else "unavailable",
        uptime_seconds=round(time.monotonic() - _STARTED_AT, 3),
        timestamp=datetime.now(timezone.utc),
    )
