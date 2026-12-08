# User Access Management Portal

Single sign-on and central role management for the company's systems.

- **One account per person.** Users sign in once at the portal and are then signed in to every system they have access to.
- **Roles and permissions per system.** Each registered system has its own roles (e.g. HR: `employee`, `manager`, `hr-admin`) and permissions (e.g. `leave.approve`). Admins decide which permissions each role grants and which roles each user holds, all in the portal.
- **Standard protocol.** The portal is an **OpenID Connect provider** (OAuth 2.0 authorization code flow + PKCE, RS256-signed JWTs). Any OIDC client library can integrate: Python, .NET, Java/Spring, Node, PHP and others.
- **Audit log** of sign-ins, SSO grants, denials and every admin change.

```
┌──────────────┐  1. redirect to /oauth/authorize   ┌──────────────────────────┐
│  HR system   │ ─────────────────────────────────► │   Access Portal          │
│  CRM system  │                                    │   React UI  +  FastAPI   │
│  ...         │ ◄───────────────────────────────── │   (OIDC provider)        │
└──────────────┘  2. back with code → exchange for  └──────────────────────────┘
                     ID/access token with "roles"
```

## Project layout

| Path | What |
|---|---|
| `backend/` | FastAPI: portal API, OIDC endpoints, SQLAlchemy models |
| `frontend/` | React + TypeScript (Vite): login, "My apps" launchpad, admin screens |
| `examples/demo_client/` | A sample "Demo HR" system showing how a system integrates |

## Running locally

Requires Python 3.11+ and Node 18+.

**1. Backend** (port 8110, the same as on the server; 8000 is used by the Logistics Price Calculator's API)

```bash
cd backend
python -m venv .venv
.venv\Scripts\activate          # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
copy .env.example .env          # set ADMIN_PASSWORD, or read the generated one from the log
uvicorn app.main:app --reload --port 8110
```

The first start creates the database, an RSA signing key in `backend/keys/`, and the initial admin account.

**2. Frontend** (port 5173). Open http://localhost:5173.

```bash
cd frontend
npm install
npm run dev
```

The Vite dev server forwards `/api`, `/oauth` and `/.well-known` to the backend, so the portal and its OIDC issuer share one origin: `http://localhost:5173`.

**3. Optional: demo systems.** Demo HR runs on port 9000, Demo CRM on port 9001.

```bash
cd backend
python -m app.seed_demo          # registers Demo HR + Demo CRM with their roles, writes their env files
python -m app.seed_users         # sample users with different roles in each system (backend must be running)
cd ../examples/demo_client
pip install -r requirements.txt
uvicorn app:app --port 9000 --env-file .env
uvicorn app:app --port 9001 --env-file crm.env     # in a second terminal
```

Sign in at http://localhost:9000, then open http://localhost:9001: the CRM signs you in automatically, without a click or a password. Every page in the demo systems requires sign-in, so when a system has no session for the user it **redirects straight to the portal** (no "Sign in" button): users already signed in there are back instantly, others see the portal's sign-in page, and either way they land on the page they asked for. This is the right pattern for internal systems. A system that also has public pages can instead check silently with `prompt=none`, which the portal supports: it returns a code if the user is already signed in, or `login_required` / `access_denied` without showing any page. Each demo system has a **Behind the scenes** page (`/behind-the-scenes`) that records every step of the sign-in as it happens: the redirects, the code, the server-to-server token exchange, the signature checks, permission checks and token refreshes. The two systems run the same example code, configured by their env files.

| Sample user | Demo HR | Demo CRM |
|---|---|---|
| alice.tan | employee | sales-rep |
| bob.lim | employee, manager | sales-manager |
| chloe.ng | hr-admin | no access |
| david.wong | employee | support-agent |
| emma.lee | no access | sales-rep, support-agent |
| frank.ho | employee | sales-rep (account disabled) |

**Tests**

```bash
cd backend
pytest
```

## Admin workflow

1. **Systems → Register system.** Enter a name, client ID, launch URL and redirect URI(s). For server-side apps, copy the client secret shown once. Untick "client secret" for browser-only SPAs or mobile apps; those use PKCE.
2. **Roles tab:** add the system's roles (e.g. `viewer`, `editor`, `admin`).
3. **Permissions tab:** add the permissions the system's code checks (e.g. `invoices.view`, `invoices.approve`), then tick which roles grant each one in the role × permission grid.
4. **Users → user → System access.** Tick the roles the user should have in each system. The page previews the permissions the user will end up with before you save.

People sign in with their **email or Employee No.** (usernames are display names only and don't sign in).

When an admin creates a user or resets their password, the portal emails them what to sign in with, the temporary password, and the sign-in address (with the mail server set below; otherwise the admin page says to tell them yourself). They must choose their own password at the next sign-in.

**Forgot password:** the sign-in page links to `/forgot-password`. The user enters their email (only an email: accounts without one ask IT) and gets a reset link there (single-use, valid 30 minutes, at most one email per account per minute; the answer is the same whether or not the account exists). Choosing a new password there signs them out everywhere. Without a mail server the page says to contact IT.

A user can sign in to a system only if they hold **at least one** of its roles. Otherwise the portal shows "Access denied" and no token is issued.

### Access requests

People without access click **Request access** under the sign-in form, enter their company email and choose a system (pre-selected when a system sent them to sign in, or when only one is offered). Only systems with **Allow access requests** switched on (system → Settings; off by default) are offered. Admins see the requests under **Access requests** (the menu shows how many are open):

- **Approve:** with no account for that email yet, enter a username (suggested from the email) and a temporary password, and choose a role: the account is created and gets the role, and must change its password at first sign-in. With an existing account, just choose the role to add. The person is emailed: a new account gets its username, **temporary password**, and where to sign in (the system's launch URL); an existing one gets the system and its username.
- **Decline:** closes the request, with an optional reason. The person is emailed that it was declined, with the reason if there is one.

The public page answers the same whether or not an account exists, ignores a repeat of an open request or a request for access the person already has, and accepts at most 5 requests an hour for one person (the Employee No. or email entered) and 100 an hour from one address (the whole office shares one public address). Requests, approvals and declines are in the audit log.

**Email (optional):** set the mail server in `backend/.env`: every active admin is emailed about each new request, and the requester about the decision. Without `SMTP_HOST`, nothing is sent, and the admin page says so after each decision (then tell the person yourself).

```
SMTP_HOST=smtp.office365.com
SMTP_PORT=587
SMTP_USER=mailbox@pahtama.com
SMTP_PASSWORD=...
SMTP_FROM=Access Portal <mailbox@pahtama.com>   # optional; defaults to "Access Portal <SMTP_USER>"
SMTP_USE_TLS=true
```

## Staff list

The `employee_profiles` table holds HR's staff list. It is used only for validation: choosing the employee when creating a user, signing in by Employee No., and checking who may request access. There is no Employees page and nothing is uploaded in the portal.

**Loading and refreshing:** run this from `backend/` with the file HR sends (it can be run again whenever HR sends a new one):

```
python -m app.seed_staff <path-to-xlsx-or-csv>
```

It adds new employees and updates the details of existing ones. It never removes or flags anyone and links no accounts. A row with a problem is skipped (that employee stays as it was) and is printed with its row number, Employee No. and message (never names or emails). It prints `added N, updated N, unchanged N, problems N`, writes one `staff.seed` audit log entry, and exits non-zero if the file cannot be read.

**The file:** `.xlsx` (first sheet only) or a UTF-8 CSV. A CSV that is not UTF-8 is read as Windows-1252, so non-Latin characters may be garbled; ask HR for `.xlsx` or UTF-8. Columns are matched ignoring case and repeated spaces: `Employee No. (new)`, `Employee Name`, `Position / Job Title`, `Organization Unit/ Department`, `Sub Department`, `Work Location`, `Employee No. (old)`, `Email` (a `No` column is ignored). Rows without an Employee No. are skipped.

**Rules**
- The key is **Employee No. (new)**: exactly 8 digits, kept as text with leading zeros (`00070001`).
- `#N/A` or a blank Email means no email. Emails are stored in lower case, must be valid addresses and must be unique. Any email domain is accepted; to allow only one domain (in the portal and in HR's file), set `ALLOWED_EMAIL_DOMAIN` (e.g. `pahtama.com`) in `backend/.env`.
- An account without an email is allowed only when it is linked to an employee. An account for someone not on the list needs an email and a reason (`not_staff_reason`).
- An existing account gets (or changes) its employee through the **Employee No.** field on its user page: the number must be on the staff list and not already used by another account; saving it clears the reason. Leaving it empty removes the link, except on an account without an email.
- An account linked to an employee takes its **name and email from the staff list** (when it is created, linked, or approved from a request) and they can't be edited while it stays linked. Only accounts not on the staff list have a name and email of their own. Re-running the seed command does not update accounts that are already linked.
- Every account has an optional **department** (`users.department`). A linked account's is the employee's department from the staff list and is locked like its name and email; an account not on the staff list may be given one of the staff list's departments (`GET /api/admin/employees/departments`), or none. The Users page can filter and export by department.
- Creating a user needs exactly one of an employee (picked from the table) or a reason for not being on the list (`not_staff_reason`). An account's employee is shown read-only on its page.
- Users sign in with their email or Employee No.; the error is "Invalid email, Employee No. or password" either way. Tokens carry `employee_no`, `email` and `department` only when the account has them.
- **Request access** takes an Employee No. or an email. The email on the staff list is always the one used, and a person not on the list gets "We couldn't find you on the staff list. Ask your manager or IT." (the hourly limits still apply: 5 per person, 100 per address). Approving links an existing account to the employee, or creates one (username and temporary password) from the staff list's details.

## Integrating a system

Systems use a standard OpenID Connect library; no portal-specific code is needed. Each system's
**Integration** tab in the portal shows a Quick start with its values filled in:

- **React app:** `oidc-client-ts` + `react-oidc-context` (sign-in, tokens, refresh, sign-out).
- **Python API:** PyJWT verifies each request's access token with the portal's public key
  (download it from `/oauth/public-key.pem`), then checks roles or permissions.
- **Server-side web apps:** the framework's own OIDC library (.NET, Spring, Authlib, openid-client…).

The Promotion Approval Form (`C:\projects\PromotionApprovalForm`) is a working example of the React + Python
setup. The older starter kits in `kits/` still work but are no longer the recommended path. The rest
of this section describes the underlying protocol.

Configure the system as an OIDC client:

| Setting | Value |
|---|---|
| Discovery URL | `https://<portal>/.well-known/openid-configuration` |
| Client ID / secret | from the system's page in the portal |
| Scopes | `openid profile email` |
| Response type | `code` (with PKCE `S256`) |
| Permissions | `permissions` claim in the ID token, access token and userinfo (array of strings). **Check these in code.** |
| Roles | `roles` claim (array of strings), for systems that only need roles |

Example ID token payload:

```json
{
  "iss": "https://portal.company.com", "sub": "42", "aud": "hr",
  "preferred_username": "alice", "name": "Alice A", "email": "alice@company.com",
  "roles": ["manager"], "permissions": ["leave.approve", "records.view_own"],
  "nonce": "...", "exp": 1790000000
}
```

The system must verify the token's signature with the JWKS (`/oauth/jwks`), and check `iss`, `aud` (its own client ID), `exp` and `nonce`. It then checks the `permissions` claim before each protected action:

```python
if "invoices.approve" not in user["permissions"]:
    raise HTTPException(403)
```

Permission names are a contract: the names in the portal must match the names the code checks. Rules that depend on the data itself ("only your own invoices") stay in the system's code. See [examples/demo_client/app.py](examples/demo_client/app.py) for a full, short implementation.

Endpoints:

| Endpoint | Purpose |
|---|---|
| `GET /oauth/authorize` | start sign-in (reuses the SSO session if the user is already signed in) |
| `POST /oauth/token` | `authorization_code` and `refresh_token` grants (refresh tokens rotate) |
| `GET /oauth/userinfo` | current profile, roles and permissions for a Bearer access token |
| `GET /oauth/jwks` | public signing keys |
| `POST /oauth/revoke` | revoke a refresh token |
| `GET /oauth/logout?client_id=…&post_logout_redirect_uri=…` | single sign-out |

**How changes propagate**

- **Role and permission changes** apply at the user's next sign-in or token refresh. Access tokens last 15 minutes by default.
- **Disabling a user** ends their portal session and revokes all refresh tokens, so they lose access to every system within one access-token lifetime.
- **Sign-out** from any system (via `/oauth/logout`) or from the portal ends the SSO session everywhere. Each system should also clear its own local session, as the demo does.

## Production checklist

- Serve the portal over **HTTPS** on one domain, and set `ISSUER`, `FRONTEND_URL` to that URL and `COOKIE_SECURE=true`.
- Build the UI (`npm run build`). FastAPI serves `frontend/dist` automatically when it exists, or you can serve it from your reverse proxy.
- Use **PostgreSQL** (see *Moving to PostgreSQL* below) and add Alembic migrations before the schema changes. Today tables are created with `create_all`.
- Keep `backend/keys/private.pem` secret and back it up. If it is lost, all systems' issued tokens become invalid.
- Run uvicorn with `--proxy-headers` behind a proxy so audit IPs are correct.
- Add login rate limiting / lockout, and consider MFA, or federating to Azure AD / Google Workspace if the company already uses one.

## Importing the Logistics Price Calculator's users

`python -m app.import_lpc` (dry run) / `--apply` copies LPC's roles, permissions and users from its own
database (`LogCalculatorTest`, using `DWBI_USER` / `DWBI_PASSWORD` from LPC's `backend/.env`) into the portal's
*Logistics Price Calculator* system. Users keep their current LPC passwords (bcrypt hashes are copied), get
`<username>@pahtama.com`, and LPC's `admin` becomes `lpc.admin`. Safe to re-run; see the script's docstring.

## Moving to PostgreSQL

The portal runs on **PostgreSQL** (driver `psycopg`, in `requirements.txt`). SQLite (the default
`sqlite:///./uam.db`) still works for local development and the tests. SQL Server is only read from: by
`migrate_db` when moving the data out of it, and by `import_lpc` (LPC's own database), which is why `pyodbc` stays.
SQLite files created before the staff list keep NOT NULL on `users.email` and `access_requests.email` (SQLite can't drop it), so accounts without an email need a new SQLite file; PostgreSQL gets it dropped automatically, once, at start-up.

**Settings** in `backend/.env`:
```
DATABASE_URL=postgresql+psycopg://127.0.0.1:5432/accessmanagement
DATABASE_USER=uam_app
DATABASE_PASSWORD=<the login's password>
```
`DATABASE_USER` / `DATABASE_PASSWORD` are added to a URL that has no user of its own, so the password needs no
URL-encoding. The login should own the database (it creates the tables on first start).

**Moving the data** (run from `backend/`):
1. **Stop the portal** so nothing changes during the copy.
2. **Copy** into an *empty* PostgreSQL database. It creates the portal's tables, refuses if they already contain
   data, copies every row keeping the IDs, moves PostgreSQL's ID counters past them, and checks the row counts.
   The source is not changed.
   ```bash
   .venv/bin/python -m app.migrate_db \
     --from "mssql+pyodbc://<user>:<password>@<server>:1433/AccessManagement?driver=ODBC+Driver+18+for+SQL+Server&TrustServerCertificate=yes" \
     --to "postgresql+psycopg://uam_app:<password>@127.0.0.1:5432/accessmanagement"
   ```
   (Passwords with special characters must be URL-encoded inside these URLs.)
3. **Point the portal at it** with the settings above, then **start it** and sign in. Keep the old database
   until you're happy; switching back is just the old `DATABASE_URL` and a restart.

Notes:
- **Capitals in usernames don't matter**, as on SQL Server: sign-in compares lower-cased names, and a unique index
  on `lower(username)` stops `Mya` and `mya` from both existing. Emails are stored lower-case.
- **Tests on PostgreSQL:** `TEST_DATABASE_URL=postgresql+psycopg://…/uam_test pytest` runs them against an empty
  PostgreSQL database instead of SQLite.
