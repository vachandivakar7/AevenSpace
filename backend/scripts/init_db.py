"""Create the database schema.

    python -m scripts.init_db          # create missing tables
    python -m scripts.init_db --drop   # drop everything first (destructive)

Run once against a fresh database. After that, schema changes belong in
migrations — this script only ever adds tables, it will never alter an existing
one to match a changed model.
"""

from __future__ import annotations

import argparse
import logging
import sys

from sqlalchemy import inspect
from sqlalchemy.exc import SQLAlchemyError

from app import models  # noqa: F401 — import registers the mappers on Base
from app.config import get_settings
from app.database import Base, engine
from app.logging_config import configure_logging

logger = logging.getLogger("init_db")


def main() -> int:
    parser = argparse.ArgumentParser(description="Create the AevenSpace database schema.")
    parser.add_argument(
        "--drop",
        action="store_true",
        help="Drop all known tables before creating them. Destroys data.",
    )
    args = parser.parse_args()

    settings = get_settings()
    configure_logging(level=settings.log_level)
    logger.info("Target database: %s", settings.safe_database_url)

    if args.drop:
        if settings.is_production:
            logger.error("Refusing to drop tables while APP_ENV=production.")
            return 2
        confirmation = input("This deletes all data in those tables. Type 'yes' to continue: ")
        if confirmation.strip().lower() != "yes":
            logger.info("Aborted.")
            return 1

    try:
        if args.drop:
            logger.warning("Dropping tables…")
            Base.metadata.drop_all(bind=engine)
        Base.metadata.create_all(bind=engine)
        tables = sorted(inspect(engine).get_table_names())
        logger.info("Done. Tables now present: %s", ", ".join(tables) or "(none)")
        return 0
    except SQLAlchemyError:
        logger.exception("Schema creation failed.")
        return 1
    finally:
        engine.dispose()


if __name__ == "__main__":
    sys.exit(main())
