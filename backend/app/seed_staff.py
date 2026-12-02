"""Load or refresh the employee_profiles table from HR's staff list (.xlsx or .csv).

    python -m app.seed_staff <path-to-xlsx-or-csv>        (run from backend/)

Adds new employees and updates the details of existing ones. It never removes or flags anyone and never links
or touches accounts, so it can be run again whenever HR sends a new file. Rows with problems are skipped (that
employee stays as it was). Names and emails are never printed.
"""
import sys
from pathlib import Path

from .database import SessionLocal, create_schema
from .deps import audit
from .staff import parse_staff_file, seed_employees


def main(argv: list[str] | None = None) -> int:
    args = sys.argv[1:] if argv is None else argv
    if len(args) != 1:
        print("Usage: python -m app.seed_staff <path-to-xlsx-or-csv>", file=sys.stderr)
        return 2
    path = Path(args[0])
    try:
        data = path.read_bytes()
        rows, problems = parse_staff_file(path.name, data)
    except (OSError, ValueError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    create_schema()
    print(f"{len(rows)} rows read, {len(problems)} problems")
    for p in problems:
        print(f"  row {p.row}, Employee No. {p.employee_no}: {p.message}")

    with SessionLocal() as db:
        added, updated, unchanged = seed_employees(db, rows)
        summary = f"added {added}, updated {updated}, unchanged {unchanged}, problems {len(problems)}"
        audit(db, None, "staff.seed", path.name[:255], summary)
        db.commit()
    print(summary)
    return 0


if __name__ == "__main__":
    sys.exit(main())
