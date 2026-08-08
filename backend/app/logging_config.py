"""Logging setup.

Plain formatted lines in development (readable in a terminal) and JSON in
production, because every hosted log platform — Cloud Logging, Datadog,
Better Stack — indexes structured fields and cannot do anything useful with a
free-text line.
"""

from __future__ import annotations

import json
import logging
import sys
from typing import Any


class JsonFormatter(logging.Formatter):
    """One JSON object per line."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": self.formatTime(record, "%Y-%m-%dT%H:%M:%S%z"),
            "level": record.levelname,
            "logger": record.name,
            "message": record.getMessage(),
        }
        if record.exc_info:
            payload["exception"] = self.formatException(record.exc_info)
        return json.dumps(payload, default=str)


def configure_logging(*, level: str = "INFO", json_output: bool = False) -> None:
    """Install a single stdout handler on the root logger.

    Writing to stdout rather than a file is intentional: containers collect
    stdout, and a log file inside an ephemeral filesystem is a log nobody
    reads.
    """
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(
        JsonFormatter()
        if json_output
        else logging.Formatter(
            fmt="%(asctime)s %(levelname)-8s %(name)s: %(message)s",
            datefmt="%H:%M:%S",
        )
    )

    root = logging.getLogger()
    # Replace rather than append, so reloads under `uvicorn --reload` don't
    # print every line two or three times.
    root.handlers = [handler]
    root.setLevel(level.upper())

    # Uvicorn installs its own handlers; let them propagate to ours instead so
    # access logs and application logs share one format.
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        uvicorn_logger = logging.getLogger(name)
        uvicorn_logger.handlers = []
        uvicorn_logger.propagate = True

    # SQLAlchemy's engine logger is noisy at INFO once echo is on.
    logging.getLogger("sqlalchemy.engine").setLevel(logging.WARNING)
