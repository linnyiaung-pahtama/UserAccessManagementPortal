# Staff List Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Admins upload HR's staff list; every account belongs to a listed employee (or is marked not on the list); staff sign in and request access with their Employee No., with or without an email; leavers are flagged.

**Architecture:** A new `employees` table filled from uploads (preview, then confirm, stateless: the browser posts the parsed rows back), linked to `users` by `employee_no`. Parsing and diffing live in one module (`app/staff.py`); a new admin router serves the Employees page; users, auth, access requests, OAuth and overview routers get the employee rules. The React admin gains an Employees page and employee pickers.

**Tech Stack:** Python 3.12, FastAPI, SQLAlchemy 2, PostgreSQL / SQLite, openpyxl (new), pytest; React 18 + TypeScript + Vite.

**Spec:** `docs/superpowers/specs/2026-11-25-staff-list-design.md`

## Global Constraints

- Employee No. (new) is the key: exactly 8 digits, kept as text with leading zeros (`00070001`).
- HR columns (match ignoring case and repeated spaces): `Employee No. (new)`, `Employee Name`, `Position / Job Title`, `Organization Unit/ Department`, `Sub Department`, `Work Location`, `Employee No. (old)`, `Email`; `No` ignored. First sheet only. Rows without an Employee No. skipped.
- `#N/A` or blank email = no email. Emails stored lower case; when set must end `@pahtama.com` (settings.allowed_email_domain) and be unique.
- Account without email: allowed only when linked to an employee. Accounts not on the list must have an email and a `not_staff_reason`.
- Leavers are flagged, never disabled automatically. Rows with problems leave that employee unchanged.
- Request access answers "We couldn't find you on the staff list. Ask your manager or IT." when not matched (user's choice B); rate limit 5/hour/address stays.
- Sign-in error stays "Invalid username or password".
- Works on PostgreSQL and SQLite; tests run on SQLite by default and must also pass with `TEST_DATABASE_URL` (PostgreSQL).
- Staff data visible to portal admins only; uploaded files are not kept.

## Review Focus

1. Excel stores `00070001` as the number 70001 → parsed as `00070001` (Task 2 `test_number_cells_keep_leading_zeros`).
2. CSV saved by Excel: UTF-8 with BOM, Burmese names, header spacing like `Organization Unit/ Department` → parsed (Task 2 `test_csv_with_bom_and_burmese`).
3. Uploading the same file twice → second preview shows no changes and no new leavers (Task 3 `test_second_identical_upload_changes_nothing`).
4. A leaver who reappears in a later upload → back on the list, no longer flagged (Task 3 `test_returning_employee_is_back_on_list`).
5. Sign-in with 8 digits when someone's username is 8 digits → an 8-digit username must equal that user's own Employee No. (Task 5 `test_eight_digit_username_must_be_own_employee_no`).

---

### Task 1: Data model and schema changes

**Files:**
- Modify: `backend/app/models.py` (User, AccessRequest; new Employee, StaffUpload)
- Modify: `backend/app/database.py` (`create_schema`)
- Modify: `backend/requirements.txt` (add `openpyxl>=3.1`)
- Test: `backend/tests/test_staff_schema.py`

**Interfaces:**
- Produces:
  - `Employee(Base)`, table `employees`: `id` int PK; `employee_no` Unicode(8) unique index; `name` Unicode(255); `position`, `department`, `sub_department`, `work_location` Unicode(255) default ""; `old_employee_no` Unicode(20) nullable; `email` Unicode(255) nullable index; `on_list` Boolean default True; `updated_at` DateTime default utcnow.
  - `StaffUpload(Base)`, table `staff_uploads`: `id`, `uploaded_at`, `uploaded_by` Unicode(100), `file_name` Unicode(255), `added`, `changed`, `left`, `problems`, `total` ints.
  - `User.employee_no` Unicode(8) nullable, unique index; `User.not_staff_reason` Unicode(500) nullable; `User.email` nullable (still unique); relationship `User.employee` (viewonly, primaryjoin on employee_no, `uselist=False`).
  - `AccessRequest.employee_no` Unicode(8) nullable index; `AccessRequest.email` nullable.
- `create_schema()` adds the new columns per dialect (existing ALTER list) and, on PostgreSQL only, `ALTER TABLE users ALTER COLUMN email DROP NOT NULL` and the same for `access_requests.email` (SQLite files created before keep NOT NULL; note it in README).

- [ ] **Step 1: Write the failing test**

```python
def test_employee_and_user_link(db_session):
    e = Employee(employee_no="00070001", name="Mya", email=None)
    u = User(username="mya", full_name="Mya", email=None, employee_no="00070001", password_hash="x")
    db_session.add_all([e, u]); db_session.commit()
    assert u.employee.name == "Mya" and u.email is None

def test_not_staff_reason_column(db_session):
    u = User(username="svc", full_name="Service", email="svc@pahtama.com", not_staff_reason="test account", password_hash="x")
    db_session.add(u); db_session.commit()
    assert db_session.get(User, u.id).not_staff_reason == "test account"
```
(`db_session`: add to `tests/conftest.py` as `SessionLocal()` with cleanup of the rows it created.)

- [ ] **Step 2: Run it to see it fail** — `pytest tests/test_staff_schema.py -v` → FAIL (`Employee` not defined).
- [ ] **Step 3: Implement the models and `create_schema` additions** as in Interfaces.
- [ ] **Step 4: Run the whole suite** — `pytest` → all pass (SQLite), and with `TEST_DATABASE_URL` set → all pass.
- [ ] **Step 5: Commit** — `git commit -m "feat(staff): employees and staff upload tables, employee link on users and requests"`

### Task 2: Parsing HR's file

**Files:**
- Create: `backend/app/staff.py`
- Test: `backend/tests/test_staff_parse.py`

**Interfaces:**
- Produces:
  - `@dataclass StaffRow: employee_no: str; name: str; position: str; department: str; sub_department: str; work_location: str; old_employee_no: str | None; email: str | None`
  - `@dataclass StaffProblem: row: int; employee_no: str; message: str` (`row` = line number in the file, header = 1)
  - `def parse_staff_file(file_name: str, data: bytes) -> tuple[list[StaffRow], list[StaffProblem]]` — `.xlsx` via openpyxl (first sheet, `data_only=True`), `.csv` via `csv` (decode `utf-8-sig`); raises `ValueError("…")` for an unknown extension or a missing required column (`Employee No. (new)`, `Employee Name`, `Email`).
  - Problems: Employee No. not 8 digits after normalising; duplicate Employee No. (all its rows become problems); email set but not `@pahtama.com`; same email on two employees (both become problems). Rows with problems are not in the returned rows.
  - Number cells: an int/float Employee No. becomes `f"{int(v):08d}"`; a text one is stripped.

- [ ] **Step 1: Write the failing tests** (build files in the test with openpyxl / bytes)

```python
def test_number_cells_keep_leading_zeros():  # Excel cell 70001
    rows, problems = parse_staff_file("s.xlsx", xlsx([HEADER, [1, 70001, "Mya", "Clerk", "Ops", "YGN", "E1", "Ops", "#N/A"]]))
    assert rows[0].employee_no == "00070001" and rows[0].email is None and problems == []

def test_csv_with_bom_and_burmese():
    data = ("﻿" + ",".join(HEADER) + "\n1,00070002,မြမြ,Clerk,Ops,YGN,,Ops,Mya@Pahtama.com\n").encode("utf-8")
    rows, _ = parse_staff_file("s.csv", data)
    assert rows[0].name == "မြမြ" and rows[0].email == "mya@pahtama.com" and rows[0].old_employee_no is None

def test_blank_rows_skipped_and_problems_reported():
    rows, problems = parse_staff_file("s.csv", csv_bytes([
        ["1", "00070003", "A", "", "", "", "", "", "a@pahtama.com"],
        ["", "", "", "", "", "", "", "", ""],
        ["2", "123", "B", "", "", "", "", "", "#N/A"],
        ["3", "00070004", "C", "", "", "", "", "", "c@gmail.com"],
        ["4", "00070005", "D", "", "", "", "", "", "a@pahtama.com"]]))
    assert [r.employee_no for r in rows] == []  # 00070003 and 00070005 share an email
    assert {p.employee_no for p in problems} == {"00070003", "123", "00070004", "00070005"}

def test_missing_column_is_an_error():
    with pytest.raises(ValueError, match="Employee No. \\(new\\)"):
        parse_staff_file("s.csv", b"Name,Email\nA,a@pahtama.com\n")
```

- [ ] **Step 2: Run** — `pytest tests/test_staff_parse.py -v` → FAIL (module missing).
- [ ] **Step 3: Implement `parse_staff_file`** (header match: `" ".join(h.split()).lower()`).
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** — `git commit -m "feat(staff): parse HR's staff list (xlsx, csv)"`

### Task 3: Preview, import and linking (backend)

**Files:**
- Modify: `backend/app/staff.py`
- Create: `backend/app/routers/employees.py`; register in `backend/app/main.py`
- Modify: `backend/app/schemas.py`
- Test: `backend/tests/test_staff_import.py`

**Interfaces:**
- Consumes: `parse_staff_file`, `StaffRow`, `StaffProblem`, `Employee`, `StaffUpload` (Tasks 1–2).
- Produces (staff.py):
  - `def diff_staff(db, rows: list[StaffRow], problem_nos: set[str]) -> StaffDiff` with `added: list[StaffRow]`, `changed: list[StaffChange(employee_no, name, field, old, new)]`, `left: list[EmployeeOut]` (on list now, not in rows, not in `problem_nos`), `linked_accounts_differ: list[(user_id, username, field, account_value, list_value)]` for name/email.
  - `def apply_staff(db, rows, problem_nos, admin: User, file_name: str, request) -> StaffUpload` — upserts rows (`on_list=True`), sets `on_list=False` for `left`, leaves `problem_nos` untouched, then `link_by_email(db)`; writes `StaffUpload` and audit `staff.upload` with counts; one transaction.
  - `def link_by_email(db) -> int` — links unlinked users to employees where `lower(user.email) == employee.email`, the employee has no linked user, and exactly one user matches.
- Produces (schemas): `StaffRowModel` (same fields as StaffRow), `StaffProblemModel`, `StaffPreview(file_name, total, rows: list[StaffRowModel], problems, added, changed, left, linked_accounts_differ)`, `StaffImport(file_name: str, rows: list[StaffRowModel], problem_nos: list[str])`, `EmployeeOut(employee_no, name, position, department, sub_department, work_location, old_employee_no, email, on_list, user_id: int | None, username: str | None, user_active: bool | None)`, `StaffUploadOut`.
- Produces (router, admin only, prefix `/api/admin/employees`):
  - `POST /preview` (multipart `file`) → `StaffPreview` (nothing saved; `ValueError` → 400 with its message)
  - `POST /import` (`StaffImport`) → `StaffUploadOut` (rows re-validated server side)
  - `GET ""?q=&filter=all|account|no_account|left` → `list[EmployeeOut]` (q matches number, name, department; limit 1000)
  - `GET /leavers` → `list[EmployeeOut]` with an active linked account and `on_list=False`
  - `GET /unlinked-accounts` → `list[UserOut]` with no `employee_no` and no `not_staff_reason`
  - `GET /uploads` → last 20 `StaffUploadOut`

- [ ] **Step 1: Write the failing tests**

```python
def test_preview_saves_nothing(admin_client):
    r = admin_client.post("/api/admin/employees/preview", files={"file": ("s.csv", CSV_A)})
    assert r.status_code == 200 and len(r.json()["added"]) == 3
    assert admin_client.get("/api/admin/employees").json() == []

def test_import_then_leaver_flagged_not_disabled(admin_client):
    imp(admin_client, CSV_A)                     # 00070001..03
    make_user(admin_client, employee_no="00070002")
    p = imp(admin_client, CSV_WITHOUT_00070002)
    assert [e["employee_no"] for e in admin_client.get("/api/admin/employees/leavers").json()] == ["00070002"]
    assert user_by_emp(admin_client, "00070002")["is_active"] is True

def test_second_identical_upload_changes_nothing(admin_client):
    imp(admin_client, CSV_A)
    pv = admin_client.post("/api/admin/employees/preview", files={"file": ("s.csv", CSV_A)}).json()
    assert pv["added"] == [] and pv["changed"] == [] and pv["left"] == []

def test_returning_employee_is_back_on_list(admin_client):
    imp(admin_client, CSV_A); imp(admin_client, CSV_WITHOUT_00070002); imp(admin_client, CSV_A)
    assert admin_client.get("/api/admin/employees?filter=left").json() == []

def test_problem_row_leaves_employee_unchanged(admin_client):
    imp(admin_client, CSV_A)
    imp(admin_client, CSV_A_WITH_00070003_BAD_EMAIL)
    e = emp(admin_client, "00070003")
    assert e["on_list"] is True and e["email"] == "c@pahtama.com"

def test_accounts_linked_by_email_on_import(admin_client):
    u = make_user_without_employee(admin_client, email="a@pahtama.com")  # existing account
    imp(admin_client, CSV_A)                                              # 00070001 has a@pahtama.com
    assert emp(admin_client, "00070001")["user_id"] == u["id"]
```

- [ ] **Step 2: Run** — `pytest tests/test_staff_import.py -v` → FAIL.
- [ ] **Step 3: Implement** `diff_staff`, `apply_staff`, `link_by_email`, the schemas and the router (`require_admin` on every route).
- [ ] **Step 4: Run** → PASS; then `pytest` → all pass.
- [ ] **Step 5: Commit** — `git commit -m "feat(staff): preview, import, leavers and email linking"`

### Task 4: Users are employees (or marked not on the list)

**Files:**
- Modify: `backend/app/schemas.py` (`UserCreate`, `UserUpdate`, `UserOut`, `Member`)
- Modify: `backend/app/routers/users.py`
- Test: `backend/tests/test_staff_users.py`

**Interfaces:**
- Consumes: `Employee`, `User.employee_no`, `User.not_staff_reason`.
- Produces:
  - `UserCreate`: `employee_no: str | None` (8 digits), `not_staff_reason: str | None` (1–500 chars), `email: EmailStr | None`; exactly one of `employee_no` / `not_staff_reason` (422 otherwise); with `not_staff_reason`, `email` is required.
  - `UserOut`: `email: str | None`, `employee_no: str | None`, `not_staff_reason: str | None`, `employee: EmployeeBrief | None` (`employee_no, name, department, position, on_list`).
  - `POST /api/admin/users/{id}/employee` body `{"employee_no": str | None, "not_staff_reason": str | None}` → `UserDetail`; links (409 if that employee already has an account) or marks not-staff; audit `user.link_employee` / `user.not_staff`.
  - `create_user`: with `employee_no` → the employee must exist and `on_list` (400 "Not on the staff list"), have no account (409 "This employee already has an account"); `email` defaults to the employee's email when omitted; full_name defaults to the employee's name. Welcome email only when the account has an email; `UserDetail.emailed` false otherwise.
  - Rule from Review Focus 5: a username of exactly 8 digits must equal the account's own `employee_no` (400 otherwise), on create and update.

- [ ] **Step 1: Write the failing tests**

```python
def test_create_requires_employee_or_reason(admin_client):
    assert create(admin_client, username="x1", email="x1@pahtama.com").status_code == 422

def test_create_from_employee_without_email(admin_client):
    imp(admin_client, CSV_A)  # 00070002 has #N/A email
    r = create(admin_client, username="00070002", employee_no="00070002", password="Temp-pass-1")
    assert r.status_code == 201 and r.json()["email"] is None and r.json()["emailed"] is False
    assert r.json()["employee"]["name"] == "B"

def test_one_account_per_employee(admin_client):
    imp(admin_client, CSV_A); create(admin_client, username="b1", employee_no="00070002", password="Temp-pass-1")
    assert create(admin_client, username="b2", employee_no="00070002", password="Temp-pass-1").status_code == 409

def test_not_on_list_needs_reason_and_email(admin_client):
    assert create(admin_client, username="svc", not_staff_reason="test", password="Temp-pass-1").status_code == 422
    assert create(admin_client, username="svc", email="svc@pahtama.com", not_staff_reason="test",
                  password="Temp-pass-1").status_code == 201

def test_eight_digit_username_must_be_own_employee_no(admin_client):
    imp(admin_client, CSV_A)
    assert create(admin_client, username="00070003", employee_no="00070001", password="Temp-pass-1").status_code == 400

def test_leaver_cannot_get_new_account(admin_client):
    imp(admin_client, CSV_A); imp(admin_client, CSV_WITHOUT_00070002)
    assert create(admin_client, username="b", employee_no="00070002", password="Temp-pass-1").status_code == 400
```

- [ ] **Step 2: Run** — `pytest tests/test_staff_users.py -v` → FAIL.
- [ ] **Step 3: Implement** the schema rules and `users.py` changes (including the link endpoint); keep existing tests passing (update existing tests' user creation to pass `not_staff_reason` where they create accounts without an employee).
- [ ] **Step 4: Run** → PASS; `pytest` → all pass.
- [ ] **Step 5: Commit** — `git commit -m "feat(staff): accounts belong to employees; no-email accounts; not-on-list reason"`

### Task 5: Sign-in by Employee No., tokens, overview

**Files:**
- Modify: `backend/app/routers/auth.py`, `backend/app/routers/oauth.py`, `backend/app/routers/overview.py`, `backend/app/schemas.py` (`Overview`)
- Test: `backend/tests/test_staff_signin.py`

**Interfaces:**
- Produces:
  - Login: when `login_name` is 8 digits, also match `User.employee_no == login_name`.
  - ID token and userinfo: add `"employee_no"` when set; omit `"email"` when None; discovery `claims_supported` gains `"employee_no"`.
  - `Overview.leavers: int` (active accounts whose employee has `on_list=False`).

- [ ] **Step 1: Write the failing tests**

```python
def test_sign_in_with_employee_no(admin_client, client):
    imp(admin_client, CSV_A); create(admin_client, username="bee", employee_no="00070002", password="Temp-pass-1")
    assert client.post("/api/auth/login", json={"username": "00070002", "password": "Temp-pass-1"}).status_code == 200

def test_unknown_employee_no_same_error(client):
    r = client.post("/api/auth/login", json={"username": "09999999", "password": "x"})
    assert r.status_code == 401 and r.json()["detail"] == "Invalid username or password"

def test_token_has_employee_no_and_no_email(...):  # reuse the SSO flow helper from test_sso_flow.py
    claims = id_token_claims_for(username="bee")
    assert claims["employee_no"] == "00070002" and "email" not in claims

def test_overview_counts_leavers(admin_client):
    ...; assert admin_client.get("/api/admin/overview").json()["leavers"] == 1
```

- [ ] **Step 2: Run** → FAIL.  **Step 3: Implement.**  **Step 4: Run** → PASS; `pytest` → all pass.
- [ ] **Step 5: Commit** — `git commit -m "feat(staff): sign in with Employee No.; employee_no claim; leavers on overview"`

### Task 6: Request access by Employee No.

**Files:**
- Modify: `backend/app/routers/access_requests.py`, `backend/app/schemas.py`
- Test: `backend/tests/test_staff_requests.py`

**Interfaces:**
- Produces:
  - `AccessRequestCreate`: `employee_no: str | None`, `email: EmailStr | None`; at least one (422).
  - `create_request`: resolve the employee (by number, else by email) among `on_list=True`; none → 404 `"We couldn't find you on the staff list. Ask your manager or IT."` (after the rate-limit check). Store `employee_no` and email (entered, else the employee's). Existing duplicate/has-access short cuts use the employee's account when linked.
  - `AccessRequestOut`: `email: str | None`, `employee_no`, `employee_name`, `department`.
  - `approve`: account resolution order: account linked to the employee → unlinked account with the request's email (link it, audit `user.link_employee`) → new account linked to the employee (`username` default rule from the spec; `email` = request email or None). Emails only when an email exists; `emailed` false otherwise.
  - Admin notification list skips admins without email.

- [ ] **Step 1: Write the failing tests**

```python
def test_request_by_employee_no_without_email(admin_client, client):
    imp(admin_client, CSV_A); allow_requests(admin_client)
    assert client.post("/api/access-requests", json={"employee_no": "00070002", "application_id": APP}).status_code == 202
    assert open_requests(admin_client)[0]["employee_name"] == "B"

def test_unknown_employee_told_plainly(client):
    r = client.post("/api/access-requests", json={"employee_no": "09999999", "application_id": APP})
    assert r.status_code == 404 and "staff list" in r.json()["detail"]

def test_approve_links_existing_unlinked_account(admin_client, client):
    u = make_user_without_employee(admin_client, email="a@pahtama.com")
    imp_without_link(...)  # employee 00070001 with a@pahtama.com, account left unlinked
    req = request_by_no(client, "00070001"); approve(admin_client, req, role)
    assert user_detail(admin_client, u["id"])["employee_no"] == "00070001"

def test_approve_without_email_creates_linked_account(admin_client, client):
    req = request_by_no(client, "00070002"); r = approve(admin_client, req, role, username="00070002",
                                                          full_name="B", password="Temp-pass-1")
    assert r["emailed"] is False and user_by_emp(admin_client, "00070002")["email"] is None
```

- [ ] **Step 2: Run** → FAIL.  **Step 3: Implement.**  **Step 4: Run** → PASS; `pytest` → all pass.
- [ ] **Step 5: Commit** — `git commit -m "feat(staff): request access by Employee No.; approve links or creates employee accounts"`

### Task 7: Employees page (frontend)

**Files:**
- Create: `frontend/src/pages/admin/EmployeesPage.tsx`
- Modify: `frontend/src/api.ts` (types and calls for Task 3's routes), `frontend/src/App.tsx` (route `admin/employees`), `frontend/src/components/Layout.tsx` (nav "Employees", after Users), `frontend/src/pages/admin/OverviewPage.tsx` ("Leavers to review" count linking to the page)

**Interfaces:**
- Consumes: Task 3 routes; Task 5 `Overview.leavers`.
- The page: Upload (file input `.xlsx,.csv`) → preview panel (counts; tables for added, changed, left, problems, linked accounts that differ) → **Save** (posts `StaffImport` with `rows` and the problem rows' numbers) or **Cancel**; after saving, each "linked account that differs" has an **Update account** button (existing PATCH with the list's name/email); list with search and filter (all / has account / no account / no longer on the list); **Leavers to review** with **Disable** (existing PATCH `is_active=false`); **Accounts not linked to an employee** with **Link to employee** (picker) and **Mark as not on the staff list** (reason); last uploads.

- [ ] **Step 1:** Build it; `npm --prefix frontend run build` passes.
- [ ] **Step 2:** In the browser (dev server), upload the real file `Staff List Update(Sheet1).csv`: preview shows 959 employees, 0 problems; save; list shows 959; filter "no account" works. Upload it again: preview shows no changes.
- [ ] **Step 3: Commit** — `git commit -m "feat(staff): Employees page"`

### Task 8: Users, requests and sign-in pages (frontend)

**Files:**
- Modify: `frontend/src/pages/admin/UsersPage.tsx`, `frontend/src/pages/admin/UserDetailPage.tsx`, `frontend/src/pages/admin/AccessRequestsPage.tsx`, `frontend/src/pages/RequestAccessPage.tsx`, `frontend/src/pages/LoginPage.tsx`, `frontend/src/api.ts`

**Interfaces:**
- Consumes: Tasks 4–6.
- New user: an employee picker first (search by number or name; shows department; disabled for employees who already have an account or are no longer on the list); name and email fill in; username defaults to the email's part before `@`, else the Employee No.; a **Not on the staff list** checkbox swaps the picker for a reason field and makes email required. After creating an account without email: a panel showing username, Employee No. and temporary password once, with "Pass these on to the person; they won't be shown again".
- User detail: employee panel (number, department, position, sub-department, work location; red "No longer on the staff list" badge); **Link to employee** / **Change**; and, when the account has no email, a warning above system access: "This account has no email. A system that identifies people by email (e.g. PAF) may not recognise them."
- Access requests: shows Employee No., name, department; approving an account without email shows the password-once panel.
- Request access: one field "Employee No. or company email"; sends `employee_no` when it is 8 digits, else `email`; shows the 404 message.
- Sign-in: label "Username, email or Employee No.".

- [ ] **Step 1:** Build; `npm --prefix frontend run build` passes.
- [ ] **Step 2:** Browser check: create an account for an employee without email (panel shows the password once); sign out; sign in with the Employee No.; request access by Employee No. on the public page; unknown number shows the message; approve it.
- [ ] **Step 3: Commit** — `git commit -m "feat(staff): employee pickers, no-email accounts, sign-in and requests by Employee No."`

### Task 9: README and full check

**Files:** Modify `README.md` (new section "Staff list": the file's columns, the Employees page, the rules, SQLite note from Task 1).

- [ ] **Step 1:** Write the section.
- [ ] **Step 2:** `pytest` (SQLite) and `TEST_DATABASE_URL=… pytest` (PostgreSQL, empty `uam_test`) → all pass; `npm --prefix frontend run build` → passes.
- [ ] **Step 3: Commit** — `git commit -m "docs: staff list"`
