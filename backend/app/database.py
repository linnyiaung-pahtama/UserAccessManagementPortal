from sqlalchemy import create_engine, event, inspect, text
from sqlalchemy.engine import URL, make_url
from sqlalchemy.orm import DeclarativeBase, sessionmaker

from .config import settings


def database_url(raw: str | None = None) -> URL:
    """DATABASE_URL, plus DATABASE_USER / DATABASE_PASSWORD when set and the URL has no user of its own
    (kept out of the URL so the password needs no URL-encoding)."""
    url = make_url(raw or settings.database_url)
    if settings.database_user and not url.username and not url.drivername.startswith("sqlite"):
        url = url.set(username=settings.database_user, password=settings.database_password)
    return url


_is_sqlite = settings.database_url.startswith("sqlite")

engine = create_engine(
    database_url(),
    connect_args={"check_same_thread": False} if _is_sqlite else {},
    # Network databases (PostgreSQL) can drop idle connections; test each one before use.
    pool_pre_ping=not _is_sqlite,
)

if _is_sqlite:

    @event.listens_for(engine, "connect")
    def _enable_sqlite_fks(dbapi_conn, _record):
        cursor = dbapi_conn.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()


SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


def create_schema() -> None:
    """Create missing tables, then add columns introduced after a database was created.
    (create_all() never alters existing tables. Use Alembic once the schema changes regularly.)"""
    _rename_tables()  # before create_all, or it would create the new names empty
    Base.metadata.create_all(engine)
    added = [  # (table, column, definition per database type)
        ("applications", "web_origins", {"sqlite": "JSON DEFAULT '[]'", "postgresql": "JSON NOT NULL DEFAULT '[]'",
                                         "mssql": "NVARCHAR(max) NOT NULL DEFAULT '[]'"}),
        ("users", "must_change_password", {"sqlite": "BOOLEAN NOT NULL DEFAULT 0", "postgresql": "BOOLEAN NOT NULL DEFAULT false",
                                           "mssql": "BIT NOT NULL DEFAULT 0"}),
        ("access_requests", "reason", {"sqlite": "VARCHAR(500) NOT NULL DEFAULT ''", "postgresql": "VARCHAR(500) NOT NULL DEFAULT ''",
                                       "mssql": "NVARCHAR(500) NOT NULL DEFAULT ''"}),
        ("applications", "allow_access_requests", {"sqlite": "BOOLEAN NOT NULL DEFAULT 0",
                                                   "postgresql": "BOOLEAN NOT NULL DEFAULT false",
                                                   "mssql": "BIT NOT NULL DEFAULT 0"}),
        ("users", "employee_no", {"sqlite": "VARCHAR(8)", "postgresql": "VARCHAR(8)", "mssql": "NVARCHAR(8) NULL"}),
        ("users", "not_staff_reason", {"sqlite": "VARCHAR(500)", "postgresql": "VARCHAR(500)",
                                       "mssql": "NVARCHAR(500) NULL"}),
        ("access_requests", "employee_no", {"sqlite": "VARCHAR(8)", "postgresql": "VARCHAR(8)",
                                            "mssql": "NVARCHAR(8) NULL"}),
        ("users", "department", {"sqlite": "VARCHAR(255)", "postgresql": "VARCHAR(255)", "mssql": "NVARCHAR(255) NULL"}),
        ("applications", "sign_in_tile", {"sqlite": "INTEGER", "postgresql": "INTEGER", "mssql": "INT NULL"}),
    ]
    dialect = engine.dialect.name
    for table, column, definitions in added:
        if column not in {c["name"] for c in inspect(engine).get_columns(table)}:
            keyword = "" if dialect == "mssql" else "COLUMN "  # SQL Server writes ADD <column>, the others ADD COLUMN
            with engine.begin() as conn:
                conn.execute(text(f"ALTER TABLE {table} ADD {keyword}{column} {definitions[dialect]}"))
    # Indexes for the new columns on databases that already existed (create_all only indexes new tables).
    # employee_no is unique per user; NULLs (accounts not on the list) don't clash in PostgreSQL or SQLite.
    # SQLite files created before this change keep NOT NULL on the email columns (SQLite can't drop it).
    if dialect in ("sqlite", "postgresql"):
        with engine.begin() as conn:
            conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS ix_users_employee_no ON users (employee_no)"))
            conn.execute(text("CREATE INDEX IF NOT EXISTS ix_access_requests_employee_no "
                              "ON access_requests (employee_no)"))
    if dialect == "postgresql":
        # People without a work email are now allowed (linked to an employee). Only alter when still NOT NULL:
        # ALTER TABLE takes an ACCESS EXCLUSIVE lock, which must not be asked for on every start-up.
        for table in ("users", "access_requests"):
            email = next(c for c in inspect(engine).get_columns(table) if c["name"] == "email")
            if not email["nullable"]:
                with engine.begin() as conn:
                    conn.execute(text(f"ALTER TABLE {table} ALTER COLUMN email DROP NOT NULL"))


def _rename_tables() -> None:
    """Tables renamed after databases already existed: (old name, new name, [(old index, new index)]).
    Rows are kept; runs only while the old table exists and the new one doesn't."""
    renamed = [
        ("employees", "employee_profiles", [("ix_employees_employee_no", "ix_employee_profiles_employee_no"),
                                            ("ix_employees_email", "ix_employee_profiles_email")]),
    ]
    dialect = engine.dialect.name
    for old, new, indexes in renamed:
        tables = set(inspect(engine).get_table_names())
        if old not in tables or new in tables:
            continue
        with engine.begin() as conn:
            if dialect == "mssql":
                conn.execute(text(f"EXEC sp_rename '{old}', '{new}'"))
                for old_ix, new_ix in indexes:
                    conn.execute(text(f"IF EXISTS (SELECT 1 FROM sys.indexes WHERE name = '{old_ix}') "
                                      f"EXEC sp_rename '{new}.{old_ix}', '{new_ix}', 'INDEX'"))
                continue
            conn.execute(text(f"ALTER TABLE {old} RENAME TO {new}"))
            if dialect == "postgresql":
                for old_ix, new_ix in indexes:
                    conn.execute(text(f"ALTER INDEX IF EXISTS {old_ix} RENAME TO {new_ix}"))
                conn.execute(text(f"ALTER INDEX IF EXISTS {old}_pkey RENAME TO {new}_pkey"))
                conn.execute(text(f"ALTER SEQUENCE IF EXISTS {old}_id_seq RENAME TO {new}_id_seq"))
            elif dialect == "sqlite":  # SQLite can't rename an index: recreate it under the new name
                for old_ix, new_ix in indexes:
                    column = old_ix.removeprefix(f"ix_{old}_")
                    unique = "UNIQUE " if column == "employee_no" else ""
                    conn.execute(text(f"DROP INDEX IF EXISTS {old_ix}"))
                    conn.execute(text(f"CREATE {unique}INDEX IF NOT EXISTS {new_ix} ON {new} ({column})"))


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
