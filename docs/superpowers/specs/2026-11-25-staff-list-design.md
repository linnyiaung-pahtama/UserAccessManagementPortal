# Staff list: accounts for staff with or without email, checked against HR's list

## Why
HR keeps the company's staff list in an Excel file. Of 959 staff, 618 have no company email (shown as `#N/A`);
only 341 have an `@pahtama.com` address. Today every UAM account needs an `@pahtama.com` email, and requesting
access, the welcome email and sign-in details all go by email, so most staff can't be given access in a normal
way. Admins can also create accounts for anyone, with nothing checking that the person really works here.

## Goals
1. Admins upload HR's staff list (Excel `.xlsx`, or `.csv`) on a new **Employees** page; UAM shows what changed
   before saving.
2. Every account belongs to an employee on the list (one account per Employee No.), except accounts an admin
   explicitly marks as **not on the staff list** (system and test accounts), with a reason.
3. Staff sign in with their **Employee No.** as well as their username or email.
4. Staff without email can have an account; their temporary password is shown to the admin once, to pass on.
5. The **Request access** page accepts an Employee No. or a company email, and only for people on the list.
6. Staff who are no longer on a newly uploaded list are **flagged** for an admin to disable; nothing is disabled
   automatically.

## Non-goals
- Reading the list from an HR system or database (it arrives as an Excel file).
- Self-service password reset for staff without email (an admin resets it and passes it on, as today).
- Changing how systems connect (tokens, claims, OIDC) beyond what is listed under "Tokens".
- SMS or other channels for staff without email.

## The staff list file (as received)
One row per employee; columns (header text as in HR's file, matched ignoring case and extra spaces):

| Column | Use |
|---|---|
| `Employee No. (new)` | **Key**: 8 digits, e.g. `00070001`, unique. Kept as text (leading zeros matter) |
| `Employee Name` | Full name |
| `Position / Job Title` | Position |
| `Organization Unit/ Department` | Department |
| `Sub Department` | Sub-department |
| `Work Location` | Work location |
| `Employee No. (old)` | Old number, e.g. `E002651`; optional |
| `Email` | Company email, or `#N/A` / blank = none |
| `No` | Row number in HR's file; ignored |

Rows without an Employee No. are skipped (HR's file has trailing empty rows). The first sheet is read.

## Design

### Data
- New table `employees`: `employee_no` (unique, text), `name`, `position`, `department`, `sub_department`,
  `work_location`, `old_employee_no` (nullable), `email` (nullable, lower case), `on_list` (true when in the latest
  upload), `updated_at`. Rows are never deleted: someone who disappears from an upload gets `on_list = false`.
- `users` gains `employee_no` (nullable, unique where set) linking to the employee, and `not_staff_reason`
  (nullable): set for accounts deliberately not on the staff list.
- `users.email` becomes nullable: an account may have no email when its employee has none. When set, it must
  still be `@pahtama.com` and unique (as today).
- New table `staff_uploads` (id, uploaded_at, uploaded_by, file_name, counts) for the history shown on the page.
- Schema changes follow the existing `create_schema` pattern (new tables via `create_all`; new columns via the
  per-dialect ALTER list), working on PostgreSQL and SQLite.

### Employees page (admins)
1. **Upload**: choose the file. UAM parses it and shows a preview, nothing saved yet:
   - new employees; employees no longer on the list; changed details (field: old -> new);
   - problems: duplicate Employee No., invalid number format (not 8 digits), email not `@pahtama.com`, an email
     used by two employees. Rows with problems are listed; the admin can save the rest or cancel. An employee
     whose row has a problem is **left as it was** (details and `on_list` unchanged): never counted as no longer on
     the list, so a typo in HR's file can't flag a current employee as a leaver.
2. **Confirm**: saves in one transaction, records a `staff_uploads` row and an audit entry with the counts.
3. **List**: search by number, name, department; filter "has account / no account / no longer on the list".
4. **Leavers to review**: accounts whose employee has `on_list = false` and that are still active, shown with a
   **Disable** button each (and in the Overview page's counts). Disabling works as today (ends sessions everywhere).
- When an employee's email or name changes in an upload, the linked account is **not** changed automatically;
  the preview lists linked accounts whose details now differ, with an **Update account** action.

### Creating and editing users
- **New user** starts by picking the employee (search by number or name). Name and email fill in from the list
  (department, position, sub-department and work location are not copied onto the account: UAM shows them from
  the linked employee, so they stay current with each upload); the admin chooses the username (default: the email's part before `@`, or the Employee No. when there
  is no email), roles, and the temporary password as today.
- An employee who already has an account can't get a second one.
- **Not on the staff list**: a checkbox that skips picking an employee and requires a reason (stored in
  `not_staff_reason`, written to the audit log). Such accounts must have an email (as today).
- Without an email, no welcome email can be sent: after creating, the page shows the username, Employee No. and
  temporary password **once**, with a note to pass them on. With an email, the welcome email is sent as today.
- Giving a system role to an account **without email** shows a warning that the system may not recognise the
  person if it identifies people by email (e.g. PAF). Changing the connected systems is out of scope.
- User detail: shows the linked employee (number, department, position, "no longer on the list" warning), and
  lets an admin link or change the employee for an existing account.
- The API enforces all of this (not only the web page).

### Signing in
- The sign-in name may be a username, an email, or an Employee No. (8 digits). Matching ignores capitals and spaces
  as today. Error messages stay the same ("Invalid username or password"), so they don't reveal which numbers exist.

### Requesting access
- The Request access page asks for **Employee No. or company email**. The request is accepted only when it matches
  an employee on the list (`on_list = true`); otherwise "We couldn't find you on the staff list. Ask your manager
  or IT." (User's choice, for now: say so plainly. This reveals which employee numbers exist to anyone who tries
  numbers, limited by the existing rate limit of 5 requests an hour per address, which stays. The alternative,
  always answering "request sent" and quietly dropping non-matches, can replace it later.)
- Requests store `employee_no`, and the email: the one entered, or else the employee's email from the list. The
  admin's Access requests page shows the employee's name and department.
- Approving: if the employee already has a linked account, roles are added to it (as today). Else, if an
  unlinked account has the employee's email, it is **linked** to the employee instead of creating a second
  account. Else a new account is created, linked to the employee. Without an email, the temporary password is shown
  to the admin once instead of emailed. The decision is emailed only when there is an email.

### Linking accounts to employees
- On **every** confirmed upload, unlinked accounts are linked to employees **by email** (ignoring capitals), only
  where the match is exact and unambiguous (one account, one employee, neither already linked).
- Accounts left unlinked are listed on the Employees page ("Accounts not linked to an employee") with actions:
  **Link to employee** or **Mark as not on the staff list** (reason required). Nothing else is changed
  automatically.
- An admin can link an account to any employee by hand, even when the emails differ, after a confirmation that
  shows both; the account's email is not changed by linking.

### Tokens
- No change to existing claims. New optional claim `employee_no` in the ID token and userinfo when the account is
  linked, so systems can use it later. `email` is omitted when the account has none. Department and position are
  not added to tokens for now.

### Audit
- `staff.upload` (counts), `user.link_employee`, `user.not_staff` (reason), and the existing user actions.

## Constraints
- Python/FastAPI/SQLAlchemy backend and React frontend as today; works on PostgreSQL (production) and SQLite (tests).
- Excel parsing with `openpyxl` (new dependency); `.csv` with Python's `csv` module (UTF-8 with or without BOM).
- Employee names may be in Burmese; stored as Unicode as today.
- Personal data: the staff list is visible to portal admins only; uploads are not kept as files.

## Approaches
| | Chosen? | Why |
|---|---|---|
| Separate `employees` table linked to accounts by Employee No. | **Yes** | Staff exist without accounts; the list can be refreshed and compared; accounts link to it |
| Pre-create a (disabled) account for every employee | No | Mixes 959 people who may never use UAM with real users; every upload would churn accounts |
| Keep the file on disk and read it when needed | No | No change preview, no history, no links between accounts and employees |

Source of the list: **upload in UAM** (chosen by the user) over reading an HR system (none available) or a one-off
import script (stale after the first change). Leavers: **flagged for an admin** (chosen by the user), not disabled
automatically.

## Calls made while writing this (open to change)
- Department and position are shown from the linked employee, not copied onto the account.
- Accounts without email get a warning when given a system role; connected systems are not changed.
- A request by Employee No. uses the employee's email from the list for the decision; approving links an existing
  unlinked account with that email rather than creating a second one.
- Rows with problems in an upload leave that employee unchanged.
- Linking by email runs on every upload (exact, unambiguous matches only); admins can link by hand.

## Left to the builder
Page layout and wording within the above; exact API shapes; how the preview is held between upload and confirm
(e.g. parsed rows posted back, or a short-lived server-side record); tests.
