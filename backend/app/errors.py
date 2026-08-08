"""Uniform error handling.

Every failure — a rejected body, a missing row, a dead database, an unexpected
crash — leaves this API as the same JSON envelope defined by
``schemas.ErrorResponse``:

    {"success": false, "error": {"code", "message", "request_id", "details"}}

Two rules drive the implementations below:

1. **Never leak internals.** Stack traces, SQL fragments and driver messages
   are logged server-side and replaced with a generic message in the response.
   A database error that echoes the failing statement hands an attacker the
   schema.
2. **Always be traceable.** Each response carries the request id, which is also
   on every log line for that request, so a user-reported "it said 500" maps to
   exact log entries.
"""

from __future__ import annotations

import logging
import uuid
from collections.abc import Awaitable, Callable

from fastapi import FastAPI, Request, status
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy.exc import IntegrityError, OperationalError, SQLAlchemyError
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import Response

from app.schemas import ErrorBody, ErrorDetail, ErrorResponse

logger = logging.getLogger(__name__)

REQUEST_ID_HEADER = "X-Request-ID"

# Starlette renamed its constant for this code (…UNPROCESSABLE_ENTITY ->
# …UNPROCESSABLE_CONTENT) and deprecated the old spelling. The number is the
# part that is stable across versions.
HTTP_422 = 422


def get_request_id(request: Request) -> str:
    """The current request's correlation id (set by the middleware below)."""
    return getattr(request.state, "request_id", "-")


def error_response(
    *,
    status_code: int,
    code: str,
    message: str,
    request: Request | None = None,
    details: list[ErrorDetail] | None = None,
) -> JSONResponse:
    """Build the standard error envelope."""
    payload = ErrorResponse(
        error=ErrorBody(
            code=code,
            message=message,
            request_id=get_request_id(request) if request is not None else None,
            details=details,
        )
    )
    headers = {}
    if request is not None:
        headers[REQUEST_ID_HEADER] = get_request_id(request)
    # mode="json" so datetimes/enums are serialised, and exclude_none keeps the
    # body free of null "details" keys.
    return JSONResponse(
        status_code=status_code,
        content=payload.model_dump(mode="json", exclude_none=True),
        headers=headers,
    )


class RequestContextMiddleware(BaseHTTPMiddleware):
    """Assigns a request id, logs the outcome, and is the last line of defence.

    The try/except here — rather than an ``app.add_exception_handler(Exception, …)``
    — is deliberate. Starlette runs that handler *outside* the CORS middleware,
    so a 500 raised in a handler would reach the browser without CORS headers
    and surface in the frontend as an opaque network error instead of a 500.
    Catching inside the middleware stack keeps the headers on.
    """

    async def dispatch(
        self, request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        # Honour an upstream id (load balancer, frontend) so a trace spans
        # services; otherwise mint one.
        incoming = request.headers.get(REQUEST_ID_HEADER, "").strip()
        request_id = incoming[:64] if incoming else str(uuid.uuid4())
        request.state.request_id = request_id

        try:
            response = await call_next(request)
        except Exception:
            logger.exception(
                "Unhandled exception on %s %s [request_id=%s]",
                request.method,
                request.url.path,
                request_id,
            )
            return error_response(
                status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
                code="internal_error",
                message="An unexpected error occurred. The incident has been logged.",
                request=request,
            )

        response.headers[REQUEST_ID_HEADER] = request_id
        if response.status_code >= 500:
            logger.error(
                "%s %s -> %s [request_id=%s]",
                request.method,
                request.url.path,
                response.status_code,
                request_id,
            )
        return response


# ── handlers ─────────────────────────────────────────────────────────────────


async def validation_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """422 — the body, query or path failed schema validation.

    Pydantic's raw error list is flattened to ``field -> message`` pairs, which
    is what a form needs to highlight the offending input.
    """
    assert isinstance(exc, RequestValidationError)
    details = [
        ErrorDetail(
            field=".".join(str(part) for part in error.get("loc", ())) or "body",
            message=str(error.get("msg", "Invalid value")),
        )
        for error in exc.errors()
    ]
    logger.info(
        "Validation failed on %s %s [request_id=%s]: %s",
        request.method,
        request.url.path,
        get_request_id(request),
        details,
    )
    return error_response(
        status_code=HTTP_422,
        code="validation_error",
        message="The request failed validation.",
        request=request,
        details=details,
    )


async def http_exception_handler(request: Request, exc: Exception) -> JSONResponse:
    """Re-shapes FastAPI's own ``HTTPException`` into the standard envelope."""
    assert isinstance(exc, StarletteHTTPException)
    code_by_status = {
        400: "bad_request",
        401: "unauthorized",
        403: "forbidden",
        404: "not_found",
        405: "method_not_allowed",
        409: "conflict",
        413: "payload_too_large",
        429: "rate_limited",
        503: "service_unavailable",
    }
    response = error_response(
        status_code=exc.status_code,
        code=code_by_status.get(exc.status_code, "http_error"),
        message=str(exc.detail),
        request=request,
    )
    # Preserve WWW-Authenticate and friends set by the raiser.
    for header, value in (exc.headers or {}).items():
        response.headers[header] = value
    return response


async def integrity_error_handler(request: Request, exc: Exception) -> JSONResponse:
    """409 — the write violated a constraint (duplicate key, bad FK)."""
    logger.warning(
        "Integrity error on %s %s [request_id=%s]: %s",
        request.method,
        request.url.path,
        get_request_id(request),
        exc,
    )
    return error_response(
        status_code=status.HTTP_409_CONFLICT,
        code="conflict",
        message="The request conflicts with existing data.",
        request=request,
    )


async def database_error_handler(request: Request, exc: Exception) -> JSONResponse:
    """503 — the database is unreachable or the query failed.

    503 rather than 500 because it is usually transient and tells the client
    (and any proxy in front) that a retry is reasonable. The driver's message
    never reaches the client.
    """
    is_connectivity = isinstance(exc, OperationalError)
    logger.error(
        "Database error on %s %s [request_id=%s]: %s",
        request.method,
        request.url.path,
        get_request_id(request),
        exc,
        exc_info=not is_connectivity,
    )
    return error_response(
        status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
        code="database_unavailable",
        message="The service is temporarily unable to reach its database. Please retry.",
        request=request,
    )


def register_exception_handlers(app: FastAPI) -> None:
    """Wire the handlers above onto the application."""
    app.add_exception_handler(RequestValidationError, validation_exception_handler)
    app.add_exception_handler(StarletteHTTPException, http_exception_handler)
    # Order matters: IntegrityError is a subclass of SQLAlchemyError, and
    # Starlette picks the most specific registered class.
    app.add_exception_handler(IntegrityError, integrity_error_handler)
    app.add_exception_handler(SQLAlchemyError, database_error_handler)
