"""Copy the portal's database to another database (e.g. SQL Server -> PostgreSQL).

    python -m app.migrate_db --from "mssql+pyodbc://<user>:<password>@127.0.0.1:1433/AccessManagement?driver=ODBC+Driver+18+for+SQL+Server&TrustServerCertificate=yes" \
                             --to "postgresql+psycopg://uam_app:<password>@127.0.0.1:5432/accessmanagement"

Note: the source must already have every current table, including employees and staff_uploads (the staff list),
so a database from before the staff list cannot be copied as-is: bring its schema up to date first.

Reads from DATABASE_URL (backend/.env) unless --from is given.
- Creates the portal's tables in the target (the target database itself must already exist).
- Refuses to run if any of those tables already has rows, so nothing is ever overwritten.
- Copies every table in foreign-key order, keeping the IDs, in one transaction: either everything is copied or
  nothing is. On PostgreSQL it then moves each ID counter past the highest copied ID, so new rows don't collide.
- Checks the row counts match.
Then point DATABASE_URL at the target and restart the portal. The source database is not changed.
"""

import argparse
import sys

from sqlalchemy import create_engine, func, inspect, select, text

from . import models  # noqa: F401  (registers the tables)
from .config import settings
from .database import Base, database_url


def _mask(url: str) -> str:
    return database_url(url).render_as_string(hide_password=True)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--to", required=True, help="target database URL")
    parser.add_argument("--from", dest="source", default=settings.database_url, help="source URL (default: DATABASE_URL)")
    args = parser.parse_args()
    if args.to == args.source:
        sys.exit("Source and target are the same database.")

    # DATABASE_USER / DATABASE_PASSWORD are added to a SQL Server URL that has no user of its own.
    source = create_engine(database_url(args.source))
    target = create_engine(database_url(args.to), pool_pre_ping=True)
    print(f"From: {_mask(args.source)}\nTo:   {_mask(args.to)}")

    tables = Base.metadata.sorted_tables  # parents before children
    missing = [t.name for t in tables if not inspect(source).has_table(t.name)]
    if missing:
        sys.exit(f"Source is missing tables: {', '.join(missing)}")

    Base.metadata.create_all(target)  # creates only tables that don't exist yet
    with target.connect() as conn:
        not_empty = {t.name: n for t in tables if (n := conn.scalar(select(func.count()).select_from(t)))}
    if not_empty:
        sys.exit("Target already has data, nothing copied: "
                 + ", ".join(f"{name} ({n} rows)" for name, n in not_empty.items()))

    counts = {}
    with source.connect() as src, target.begin() as dst:  # one transaction on the target
        for table in tables:
            rows = [dict(r._mapping) for r in src.execute(select(table))]
            if rows:
                dst.execute(table.insert(), rows)
            counts[table.name] = len(rows)
            print(f"  {table.name:<22} {len(rows):>6} rows")
        if target.dialect.name == "postgresql":
            # The rows kept their IDs, but PostgreSQL's ID counters (sequences) didn't move: point each one past
            # the highest copied ID, or the next new user, role or log entry would fail with "duplicate key".
            for table in tables:
                col = table.autoincrement_column
                if col is not None:
                    dst.execute(text(
                        f"SELECT setval(pg_get_serial_sequence('{table.name}', '{col.name}'), "
                        f"COALESCE((SELECT MAX({col.name}) FROM {table.name}), 0) + 1, false)"))

    with target.connect() as conn:
        wrong = {t.name: (counts[t.name], n) for t in tables
                 if (n := conn.scalar(select(func.count()).select_from(t))) != counts[t.name]}
    if wrong:
        sys.exit(f"Row counts differ (source, target): {wrong}")
    print("Done: every table copied and counts match. Now set DATABASE_URL to the target and restart the portal.")


if __name__ == "__main__":
    main()
