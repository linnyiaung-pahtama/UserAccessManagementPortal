"""Seed the employee_profiles table in tests the way the seed command does (no upload endpoint exists any more)."""


def seed_csv(data: bytes, file_name: str = "s.csv"):
    """Parse an HR file and seed employees from it. Returns (added, updated, unchanged, problems)."""
    from app.database import SessionLocal
    from app.staff import parse_staff_file, seed_employees

    rows, problems = parse_staff_file(file_name, data)
    with SessionLocal() as db:
        added, updated, unchanged = seed_employees(db, rows)
        db.commit()
    return added, updated, unchanged, problems
