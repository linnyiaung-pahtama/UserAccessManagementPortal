from datetime import datetime
from urllib.parse import urlparse

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

USERNAME_PATTERN = r"^[A-Za-z0-9._-]{3,100}$"
ROLE_PATTERN = r"^[a-z0-9._:-]{1,100}$"  # lowercase only (names are lowercased when saved)
PERMISSION_PATTERN = r"^[a-z0-9._:-]{1,100}$"
# Accepted on updates so a role or permission made before names were lowercase can keep its name while its
# description is edited; a rename is lowercased (routers/applications.py).
EXISTING_NAME_PATTERN = r"^[A-Za-z0-9._:-]{1,100}$"


def _lower(v):
    return v.strip().lower() if isinstance(v, str) else v


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------------------------------------------------------------- auth

class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=255)  # username or email
    password: str = Field(min_length=1, max_length=200)


class ChangePasswordRequest(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=72)


# ---------------------------------------------------------------- users

class EmployeeBrief(ORM):
    employee_no: str
    name: str
    department: str
    position: str
    on_list: bool


class UserOut(ORM):
    id: int
    username: str
    full_name: str = ""  # empty for accounts made before names were used: show the username instead
    email: str | None = None  # empty only for an account linked to an employee with no email
    employee_no: str | None = None
    not_staff_reason: str | None = None
    employee: EmployeeBrief | None = None
    is_active: bool
    is_admin: bool
    must_change_password: bool = False
    created_at: datetime
    last_login_at: datetime | None


class UserDetail(UserOut):
    role_ids: list[int]
    emailed: bool = False  # after creating: whether their sign-in details are being emailed (a mail server is set)


class SystemAccess(BaseModel):
    application_id: int
    application_name: str
    roles: list[str]


class UserListItem(UserOut):
    access: list[SystemAccess]


def _strip(v):
    return v.strip() if isinstance(v, str) else v


EMPLOYEE_NO_PATTERN = r"^\d{8}$"


class UserCreate(BaseModel):
    username: str = Field(pattern=USERNAME_PATTERN)
    full_name: str | None = Field(default=None, min_length=1, max_length=255)  # defaults to the employee's name
    email: EmailStr | None = None  # defaults to the employee's email; required when not on the staff list
    employee_no: str | None = Field(default=None, pattern=EMPLOYEE_NO_PATTERN)
    not_staff_reason: str | None = Field(default=None, min_length=1, max_length=500)
    password: str = Field(min_length=8, max_length=72)
    is_admin: bool = False
    is_active: bool = True
    role_ids: list[int] = []  # system access to give straight away (roles in any systems)

    _strip_name = field_validator("full_name", "not_staff_reason", mode="before")(_strip)

    @model_validator(mode="after")
    def _employee_or_reason(self):
        if (self.employee_no is None) == (self.not_staff_reason is None):
            raise ValueError("Give either employee_no or not_staff_reason (exactly one)")
        if self.employee_no is None and (self.email is None or self.full_name is None):
            raise ValueError("An account that is not on the staff list needs full_name and email")
        return self


class LinkEmployeeRequest(BaseModel):
    employee_no: str | None = Field(default=None, pattern=EMPLOYEE_NO_PATTERN)
    not_staff_reason: str | None = Field(default=None, min_length=1, max_length=500)

    _strip_reason = field_validator("not_staff_reason", mode="before")(_strip)

    @model_validator(mode="after")
    def _exactly_one(self):
        if (self.employee_no is None) == (self.not_staff_reason is None):
            raise ValueError("Give either employee_no or not_staff_reason (exactly one)")
        return self


class UserUpdate(BaseModel):
    username: str | None = Field(default=None, pattern=USERNAME_PATTERN)
    full_name: str | None = Field(default=None, min_length=1, max_length=255)
    email: EmailStr | None = None
    password: str | None = Field(default=None, min_length=8, max_length=72)
    is_admin: bool | None = None
    is_active: bool | None = None

    _strip_name = field_validator("full_name", mode="before")(_strip)


class AssignRolesRequest(BaseModel):
    role_ids: list[int]


# ---------------------------------------------------------------- applications & roles

class RoleOut(ORM):
    id: int
    application_id: int
    name: str
    description: str
    permission_ids: list[int] = []


class PermissionOut(ORM):
    id: int
    application_id: int
    name: str
    description: str


class PermissionCreate(BaseModel):
    name: str = Field(pattern=PERMISSION_PATTERN)
    description: str = ""

    _lower_name = field_validator("name", mode="before")(_lower)


class PermissionUpdate(BaseModel):
    name: str | None = Field(default=None, pattern=EXISTING_NAME_PATTERN)
    description: str | None = None


class RolePermissionsRequest(BaseModel):
    """Full role → permission mapping for one application: {role_id: [permission_id, ...]}."""
    roles: dict[int, list[int]]


class RoleCreate(BaseModel):
    name: str = Field(pattern=ROLE_PATTERN)
    description: str = ""

    _lower_name = field_validator("name", mode="before")(_lower)


class RoleUpdate(BaseModel):
    name: str | None = Field(default=None, pattern=EXISTING_NAME_PATTERN)
    description: str | None = None


def _validate_uris(uris: list[str]) -> list[str]:
    cleaned = []
    for uri in uris:
        uri = uri.strip()
        if not uri:
            continue
        parsed = urlparse(uri)
        if parsed.scheme not in ("http", "https") or not parsed.netloc or parsed.fragment:
            raise ValueError(f"Invalid redirect URI: {uri!r} (absolute http(s) URL without #fragment)")
        cleaned.append(uri)
    return cleaned


def _validate_origins(origins: list[str]) -> list[str]:
    """Origins are scheme://host[:port] only, e.g. https://lpc.company.com."""
    cleaned = []
    for origin in origins:
        origin = origin.strip().rstrip("/").lower()
        if not origin:
            continue
        parsed = urlparse(origin)
        if parsed.scheme not in ("http", "https") or not parsed.netloc or parsed.path or parsed.query \
                or parsed.fragment:
            raise ValueError(f"Invalid web origin: {origin!r} (use scheme://host[:port], no path)")
        if origin not in cleaned:
            cleaned.append(origin)
    return cleaned


class ApplicationCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    # No client_id here: the portal generates it from the name (see applications._generate_client_id).
    description: str = ""
    home_url: str = Field(default="", max_length=500)
    redirect_uris: list[str] = []
    web_origins: list[str] = []
    confidential: bool = True  # False for SPAs / mobile apps (PKCE, no secret)

    @field_validator("redirect_uris")
    @classmethod
    def _check_uris(cls, v):
        return _validate_uris(v)

    @field_validator("web_origins")
    @classmethod
    def _check_origins(cls, v):
        return _validate_origins(v)


class ApplicationUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    description: str | None = None
    home_url: str | None = Field(default=None, max_length=500)
    redirect_uris: list[str] | None = None
    web_origins: list[str] | None = None
    is_active: bool | None = None
    allow_access_requests: bool | None = None

    @field_validator("redirect_uris")
    @classmethod
    def _check_uris(cls, v):
        return None if v is None else _validate_uris(v)

    @field_validator("web_origins")
    @classmethod
    def _check_origins(cls, v):
        return None if v is None else _validate_origins(v)


class ApplicationOut(ORM):
    id: int
    name: str
    description: str
    client_id: str
    redirect_uris: list[str]
    web_origins: list[str] = []
    home_url: str
    is_active: bool
    is_confidential: bool
    allow_access_requests: bool = False  # listed on the public Request access page
    sign_in_tile: int | None = None  # place among the sign-in page's tiles; None = not shown there

    @field_validator("web_origins", mode="before")
    @classmethod
    def _none_is_empty(cls, v):
        return v or []
    created_at: datetime
    roles: list[RoleOut]
    permissions: list[PermissionOut] = []
    member_count: int = 0


class ApplicationWithSecret(ApplicationOut):
    client_secret: str | None = None  # shown once, never stored in clear text


class Member(BaseModel):
    user_id: int
    username: str
    full_name: str = ""
    email: str | None = None
    employee_no: str | None = None
    is_active: bool
    roles: list[str]


# ---------------------------------------------------------------- self-service & audit

class MyApplication(BaseModel):
    id: int
    name: str
    description: str
    home_url: str
    roles: list[str]
    permissions: list[str] = []


class SystemSummary(BaseModel):
    id: int
    name: str
    is_active: bool
    role_count: int
    member_count: int


class Overview(BaseModel):
    users_total: int
    users_active: int
    admins: int
    systems_total: int
    sign_ins_24h: int
    failed_sign_ins_24h: int
    sso_grants_24h: int
    denied_24h: int
    leavers: int
    systems: list[SystemSummary]


class AuditOut(ORM):
    id: int
    created_at: datetime
    actor_username: str | None
    action: str
    target: str
    detail: str
    ip: str


# ---------------------------------------------------------------- access requests

class RequestableSystem(BaseModel):
    """An active system shown on the public Request access page."""
    id: int
    name: str
    client_id: str  # lets the page pre-select the system the person came from


class AccessRequestCreate(BaseModel):
    employee_no: str | None = Field(default=None, pattern=EMPLOYEE_NO_PATTERN)
    email: EmailStr | None = None
    application_id: int

    @model_validator(mode="after")
    def _one_of(self):
        if not self.employee_no and not self.email:
            raise ValueError("Give your Employee No. or your email")
        return self


class RoleChoice(BaseModel):
    id: int
    name: str


class AccessRequestOut(BaseModel):
    id: int
    email: str | None
    employee_no: str | None = None
    employee_name: str | None = None
    department: str | None = None
    application_id: int
    application_name: str
    status: str  # open, approved, declined
    created_at: datetime
    handled_at: datetime | None
    handled_by: str | None
    reason: str = ""  # why it was declined
    user_id: int | None  # the account with this email, if there is one
    username: str | None
    user_active: bool | None
    current_roles: list[str]  # the account's roles in this system already
    roles: list[RoleChoice]  # the system's roles, to choose from when approving
    emailed: bool = False  # after approve/decline: whether the requester is being emailed (a mail server is set)


class AccessRequestApprove(BaseModel):
    role_id: int
    # Only when there is no account with the request's email yet: the new account.
    username: str | None = Field(default=None, pattern=USERNAME_PATTERN)
    full_name: str | None = Field(default=None, max_length=255)
    password: str | None = Field(default=None, min_length=8, max_length=72)

    _strip_name = field_validator("full_name", mode="before")(_strip)


class AccessRequestDecline(BaseModel):
    reason: str = Field(default="", max_length=500)  # optional; included in the email to the requester


# ---------------------------------------------------------------- staff list

class StaffRowModel(BaseModel):
    employee_no: str
    name: str
    position: str = ""
    department: str = ""
    sub_department: str = ""
    work_location: str = ""
    old_employee_no: str | None = None
    email: str | None = None


class StaffProblemModel(BaseModel):
    row: int
    employee_no: str
    message: str


class EmployeeOut(BaseModel):
    employee_no: str
    name: str
    position: str
    department: str
    sub_department: str
    work_location: str
    old_employee_no: str | None
    email: str | None
    on_list: bool
    user_id: int | None = None
    username: str | None = None
    user_active: bool | None = None


class StaffChangeModel(BaseModel):
    employee_no: str
    name: str
    field: str
    old: str | None
    new: str | None


class LinkedAccountDiffModel(BaseModel):
    user_id: int
    username: str
    field: str  # name or email
    account_value: str | None
    list_value: str | None


class StaffPreview(BaseModel):
    file_name: str
    total: int
    rows: list[StaffRowModel]
    problems: list[StaffProblemModel]
    added: list[StaffRowModel]
    changed: list[StaffChangeModel]
    left: list[EmployeeOut]
    linked_accounts_differ: list[LinkedAccountDiffModel]


class StaffImport(BaseModel):
    file_name: str = Field(max_length=255)
    rows: list[StaffRowModel]
    problem_nos: list[str] = []


class StaffUploadOut(ORM):
    id: int
    uploaded_at: datetime
    uploaded_by: str
    file_name: str
    added: int
    changed: int
    left: int
    problems: int
    total: int


# ---------------------------------------------------------------- sign-in page tiles

# Most application tiles around the sign-in card. Admins choose how many (0 up to this) by how many systems they give
# a place; the frontend's src/signInTiles.ts has the same limit and lays them out.
SIGN_IN_TILES_MAX = 12


class SignInTile(BaseModel):
    """An application an admin chose to show on the public sign-in page."""
    id: int
    name: str


class SignInTilesUpdate(BaseModel):
    application_ids: list[int] = []  # in display order; at most SIGN_IN_TILES_MAX (checked by the router)
