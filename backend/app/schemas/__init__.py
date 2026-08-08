"""Pydantic schemas — the API's contract.

Request and response models are kept separate from the ORM models on purpose:
a client must not be able to set ``id`` or ``created_at`` by including them in
a body, and what leaves the process is decided here rather than by whatever
columns a table happens to have.
"""

from app.schemas.common import ErrorBody, ErrorDetail, ErrorResponse, HealthResponse

__all__ = ["ErrorBody", "ErrorDetail", "ErrorResponse", "HealthResponse"]
