import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  api, EMAIL_DOMAIN, EMAIL_PATTERN, errorMessage, formatDate, generatePassword, parseDate,
  type Application, type AuditEntry, type Employee, type UserDetail, type UserListItem,
} from "../../api";
import { EmployeePicker, SignInDetails } from "../../components/EmployeePicker";
import { suggestUsername } from "../../username";
import { useFeedback } from "../../components/feedback";
import Icon from "../../components/Icon";
import { Alert, Avatar, Badge, EmptyState, Modal, PageHeader, PasswordInput, Spinner, StatusBadge, SystemIcon, Tabs, TimeAgo } from "../../components/ui";
import { actionTone, describe } from "./AuditPage";
import { IntegrationStrip, Stat } from "./OverviewPage";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

function UserPanel({ user: u, onOpen }: { user: UserListItem; onOpen: () => void }) {
  const [tab, setTab] = useState<"access" | "profile">("access");
  const name = u.full_name || u.username;
  return (
    <aside className="card user-panel">
      <div className="user-panel-head">
        <Avatar name={name} size={52} />
        <div className="grow">
          <h2>{name}</h2>
          <div className="row small" style={{ marginTop: 4 }}>
            <StatusBadge active={u.is_active} />
            {u.is_admin && <Badge tone="blue">Administrator</Badge>}
          </div>
        </div>
      </div>
      <Tabs
        tabs={[
          { id: "access", label: <>App Access <span className="count">{u.access.length}</span></> },
          { id: "profile", label: "Profile" },
        ]}
        value={tab}
        onChange={setTab}
      />
      <div className="user-panel-body" key={tab}>
        {tab === "access" ? (
          u.access.length === 0 ? (
            <EmptyState icon="lock" title="No application access">Assign a role to give this user access.</EmptyState>
          ) : (
            <table className="access-table">
              <thead><tr><th>Application</th><th>Role</th></tr></thead>
              <tbody>
                {u.access.map((a) => (
                  <tr key={a.application_id}>
                    <td>
                      <div className="row" style={{ flexWrap: "nowrap" }}>
                        <span style={{ transform: "scale(.7)", margin: "-8px -6px" }}><SystemIcon name={a.application_name} /></span>
                        <strong>{a.application_name}</strong>
                      </div>
                    </td>
                    <td><div className="chips">{a.roles.map((r) => <Badge key={r} tone="blue">{cap(r)}</Badge>)}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        ) : (
          <dl className="kv" style={{ marginTop: 0 }}>
            <dt>Username</dt><dd><code>{u.username}</code></dd>
            <dt>Email</dt><dd>{u.email ?? <span className="muted">None</span>}</dd>
            {u.employee_no && <><dt>Employee No.</dt><dd>{u.employee_no}</dd></>}
            <dt>Department</dt><dd>{u.department || <span className="muted">None</span>}</dd>
            <dt>Created</dt><dd>{formatDate(u.created_at)}</dd>
            <dt>Last sign-in</dt><dd><TimeAgo value={u.last_login_at} /></dd>
            <dt>Password</dt><dd>{u.must_change_password ? <Badge tone="amber">Must change at next sign-in</Badge> : <Badge tone="green">Set by user</Badge>}</dd>
          </dl>
        )}
      </div>
      <div className="panel-foot">
        <button className="btn" onClick={onOpen}><Icon name="user" /> Full profile</button>
        <button className="btn primary" onClick={onOpen}><Icon name="key" /> Manage access</button>
      </div>
      <div className="panel-note">Disabling a user blocks sign-in across all connected apps.</div>
    </aside>
  );
}

const emptyForm = { username: "", full_name: "", email: "", password: "", is_admin: false };

const FILTERS = {
  all: { label: "All", match: () => true },
  active: { label: "Active", match: (u: UserListItem) => u.is_active },
  disabled: { label: "Disabled", match: (u: UserListItem) => !u.is_active },
  noaccess: { label: "No access", match: (u: UserListItem) => u.access.length === 0 },
  admins: { label: "Admins", match: (u: UserListItem) => u.is_admin },
} as const;
type FilterId = keyof typeof FILTERS;
const NO_DEPARTMENT = "__none__"; // the department filter's "No department"

export default function UsersPage() {
  const navigate = useNavigate();
  const { toast } = useFeedback();
  const [params] = useSearchParams();
  const [users, setUsers] = useState<UserListItem[] | null>(null);
  const [q, setQ] = useState(params.get("q") ?? "");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [appCount, setAppCount] = useState(0);
  const [pending, setPending] = useState(0);
  const [activity, setActivity] = useState<AuditEntry[]>([]);

  useEffect(() => setQ(params.get("q") ?? ""), [params]);

  useEffect(() => {
    api.get<Application[]>("/api/admin/applications").then((a) => setAppCount(a.length)).catch(() => {});
    api.get<{ open: number }>("/api/admin/access-requests/count").then((r) => setPending(r.open)).catch(() => {});
    api.get<AuditEntry[]>("/api/admin/audit?limit=5").then(setActivity).catch(() => {});
    api.get<string[]>("/api/admin/employees/departments").then(setDepartments).catch(() => {});
  }, []);
  const [filter, setFilter] = useState<FilterId>("all");
  // "" = all departments, NO_DEPARTMENT = accounts without one, else a department's name.
  const [department, setDepartment] = useState("");
  // The staff list's departments (to filter by, and to choose from for someone not on the list).
  const [departments, setDepartments] = useState<string[]>([]);
  const [error, setError] = useState("");

  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  // System access to give the new user straight away (role ids), from the registered systems.
  const [systems, setSystems] = useState<Application[] | null>(null);
  const [roleIds, setRoleIds] = useState<Set<number>>(new Set());
  // Who the account is for: an employee from the staff list, or (checkbox) someone who isn't on it, with a reason.
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [notStaff, setNotStaff] = useState(false);
  const [reason, setReason] = useState("");
  const [newDepartment, setNewDepartment] = useState(""); // only for someone not on the staff list; optional
  // An account made without an email: its sign-in details are shown once, to pass on in person.
  const [created, setCreated] = useState<{ user: UserDetail; password: string } | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      api
        .get<UserListItem[]>(`/api/admin/users${q ? `?q=${encodeURIComponent(q)}` : ""}`)
        .then(setUsers)
        .catch((e) => setError(errorMessage(e)));
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  function openForm() {
    setForm(emptyForm);
    setEmployee(null);
    setNotStaff(false);
    setReason("");
    setNewDepartment("");
    setRoleIds(new Set());
    setFormError("");
    setShowForm(true);
    api.get<Application[]>("/api/admin/applications").then(setSystems).catch((e) => setFormError(errorMessage(e)));
  }

  function toggleRole(id: number) {
    const next = new Set(roleIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setRoleIds(next);
  }

  function pickEmployee(e: Employee | null) {
    setEmployee(e);
    if (e) setForm((f) => ({ ...f, full_name: e.name, email: e.email ?? "", username: suggestUsername(e.name, e.employee_no, (users ?? []).map((u) => u.username)) }));
    else setForm((f) => ({ ...f, full_name: "", email: "", username: "" }));
  }

  function toggleNotStaff(on: boolean) {
    setNotStaff(on);
    setEmployee(null);
    setNewDepartment("");
    setForm((f) => ({ ...f, full_name: "", email: "", username: "" }));
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setFormError("");
    if (!notStaff && !employee) {
      setFormError("Choose the employee this account is for, or tick \"Not on the staff list\".");
      return;
    }
    setSaving(true);
    try {
      const { full_name, email, ...rest } = form;
      const body = {
        ...rest,
        // An employee's name and email come from the staff list; only someone not on it gives them here.
        ...(notStaff
          ? { not_staff_reason: reason, full_name, email, ...(newDepartment ? { department: newDepartment } : {}) }
          : { employee_no: employee!.employee_no }),
        role_ids: [...roleIds],
      };
      const made = await api.post<UserDetail>("/api/admin/users", body);
      if (!made.email) {
        // Nobody to email: show the details once.
        setShowForm(false);
        setCreated({ user: made, password: form.password });
        setSaving(false);
        return;
      }
      toast(made.emailed
        ? `${made.username} created and emailed their sign-in details${roleIds.size ? " and system links" : ""}.`
        : `${made.username} created. Mail isn't set up: give them their sign-in details yourself.`);
      navigate(`/admin/users/${made.id}`);
    } catch (err) {
      setFormError(errorMessage(err));
      setSaving(false);
    }
  }

  function closeCreated() {
    const id = created?.user.id;
    setCreated(null);
    if (id) navigate(`/admin/users/${id}`);
  }

  const shown = users?.filter((u) =>
    FILTERS[filter].match(u) &&
    (department === "" || (department === NO_DEPARTMENT ? !u.department : u.department === department))) ?? [];
  const selected = shown.find((u) => u.id === selectedId) ?? shown[0] ?? null;

  function exportCsv() {
    if (!users) return;
    const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
    const rows = [["Name", "Username", "Email", "Department", "Status", "Admin", "Applications", "Last sign-in"]].concat(
      shown.map((u) => [
        u.full_name, u.username, u.email ?? "", u.department ?? "", u.is_active ? "Active" : "Disabled", u.is_admin ? "Yes" : "No",
        u.access.map((a) => `${a.application_name} (${a.roles.join("/")})`).join("; "),
        u.last_login_at ? formatDate(u.last_login_at) : "Never",
      ]),
    );
    const blob = new Blob([rows.map((r) => r.map(esc).join(",")).join("\r\n")], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `users-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    toast(`Exported ${shown.length} user${shown.length === 1 ? "" : "s"}.`);
  }

  const kpi = {
    active: users?.filter((u) => u.is_active).length ?? 0,
    disabled: users?.filter((u) => !u.is_active).length ?? 0,
  };

  return (
    <>
      <PageHeader
        title="User Access Management"
        subtitle="Manage application access from one place. One account signs in to every system it holds a role in."
        actions={<>
          <button className="btn" onClick={exportCsv} disabled={!users?.length}><Icon name="download" /> Export users</button>
          <button className="btn primary" onClick={openForm}><Icon name="plus" /> Add User</button>
        </>}
      />
      <Alert>{error}</Alert>

      <div className="stats stagger">
        <Stat icon="user" label="Active users" value={kpi.active} sub={`${users?.length ?? 0} accounts in total`} />
        <Stat icon="layers" label="Connected apps" value={appCount} sub="registered for SSO" tone="green" to="/admin/applications" />
        <Stat icon="clock" label="Pending requests" value={pending} sub="waiting for review" tone="amber" to="/admin/access-requests" />
        <Stat icon="ban" label="Disabled users" value={kpi.disabled} sub="blocked from every app" tone="red" />
      </div>

      <div className="users-split">
        <div>
          <div className="card flush">
            <div className="toolbar">
              <div className="segmented">
                {(Object.keys(FILTERS) as FilterId[]).map((id) => (
                  <button key={id} className={filter === id ? "active" : ""} onClick={() => setFilter(id)}>
                    {FILTERS[id].label}
                    {users && <span className="count">{users.filter(FILTERS[id].match).length}</span>}
                  </button>
                ))}
              </div>
              <select
                aria-label="Department"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                style={{ width: "auto", maxWidth: 190 }}
              >
                <option value="">All departments</option>
                {departments.map((d) => <option key={d} value={d}>{d}</option>)}
                <option value={NO_DEPARTMENT}>No department</option>
              </select>
              <div className="search-box">
                <Icon name="search" />
                <input placeholder="Search name or email…" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
            </div>

            {!users && !error && <Spinner />}
            {users && shown.length === 0 && (
              <EmptyState icon="users" title="No users found">{q ? "Try a different search." : "Nobody matches this filter."}</EmptyState>
            )}
            {shown.length > 0 && (
              <div className="table-wrap">
                <table className="table hover stack-sm users-table">
                  <thead>
                    <tr>
                      <th>User</th>
                      <th className="col-dept">Department</th>
                      <th className="col-status">Status</th>
                      <th className="col-apps">Apps</th>
                      <th className="col-last">Last sign-in</th>
                      <th className="col-go"><span className="sr-only">Open</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((u) => (
                      <tr
                        key={u.id}
                        onClick={() => setSelectedId(u.id)}
                        onDoubleClick={() => navigate(`/admin/users/${u.id}`)}
                        className={`clickable${selected?.id === u.id ? " selected" : ""}`}
                      >
                        <td>
                          <div className="person">
                            <Avatar name={u.full_name || u.username} size={36} />
                            <div className="person-text">
                              <div className="person-name">
                                <span className="truncate" title={u.full_name || u.username}>{u.full_name || u.username}</span>
                                {u.is_admin && <Badge tone="blue">Admin</Badge>}
                              </div>
                              <div className="muted small truncate" title={u.email ?? undefined}>{u.email ?? (u.employee_no ? `No email · ${u.employee_no}` : "")}</div>
                            </div>
                          </div>
                        </td>
                        <td className="col-dept truncate" title={u.department ?? undefined}>{u.department || <span className="muted">None</span>}</td>
                        <td className="col-status">{u.must_change_password && u.is_active ? <Badge tone="amber" dot>Pending</Badge> : <StatusBadge active={u.is_active} />}</td>
                        <td className="col-apps"><strong>{u.access.length}</strong></td>
                        <td className="col-last muted nowrap"><TimeAgo value={u.last_login_at} /></td>
                        <td className="col-go right">
                          <button className="btn ghost icon-btn" title="Open full profile" onClick={(e) => { e.stopPropagation(); navigate(`/admin/users/${u.id}`); }}>
                            <Icon name="chevronRight" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {users && <div className="list-pad muted small" style={{ borderTop: "1px solid var(--border)" }}>Showing {shown.length} of {users.length} users</div>}
          </div>

          <div className="card activity-card">
            <div className="card-header">
              <h2>Recent access activity</h2>
              <Link to="/admin/audit" className="small">View all <Icon name="chevronRight" size={13} /></Link>
            </div>
            {activity.length === 0 && <p className="muted small">No activity yet.</p>}
            {activity.map((e) => {
              const { verb, target } = describe(e);
              return (
                <div key={e.id} className="activity-row">
                  <span className={`dot ${actionTone(e.action)}`} style={{ marginTop: 0 }} />
                  <time>{parseDate(e.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>
                  <span className="grow">{target} <span className="muted">· {verb}</span></span>
                  <span className="muted small">{e.actor_username || "System"}</span>
                </div>
              );
            })}
          </div>
        </div>

        {selected && <UserPanel key={selected.id} user={selected} onOpen={() => navigate(`/admin/users/${selected.id}`)} />}
      </div>

      <Modal
        open={showForm}
        title="New user"
        width={680}
        onClose={() => setShowForm(false)}
        footer={
          <>
            <button className="btn" onClick={() => setShowForm(false)}>Cancel</button>
            <button className="btn primary" form="new-user" disabled={saving}>{saving ? "Creating…" : "Create user"}</button>
          </>
        }
      >
        <form id="new-user" className="form-grid" onSubmit={handleCreate}>
          <div className="span-2"><Alert>{formError}</Alert></div>
          <div className="span-2">
            {notStaff ? (
              <label>
                Why are they not on the staff list?
                <input
                  value={reason}
                  required
                  autoFocus
                  maxLength={500}
                  placeholder="e.g. Contractor, external auditor"
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
            ) : (
              <>
                <div className="label">Employee</div>
                <EmployeePicker value={employee} onChange={pickEmployee} autoFocus />
              </>
            )}
            <label className="check">
              <input type="checkbox" checked={notStaff} onChange={(e) => toggleNotStaff(e.target.checked)} />
              <span>
                Not on the staff list
                <span className="hint">For someone HR doesn't list. An email address is then required.</span>
              </span>
            </label>
          </div>
          {(employee || notStaff) && (
            <>
              <label className={notStaff ? "span-2" : undefined}>
                Full name
                {notStaff ? (
                  <input
                    value={form.full_name}
                    required
                    maxLength={255}
                    placeholder="e.g. Mya Thida"
                    onChange={(e) => setForm({ ...form, full_name: e.target.value })}
                  />
                ) : (
                  <input value={employee?.name ?? ""} disabled />
                )}
                {!notStaff && <span className="hint">From the staff list.</span>}
              </label>
              {!notStaff && (
                <label>
                  Employee No.
                  <input value={employee?.employee_no ?? ""} disabled />
                  <span className="hint">From the staff list. They can sign in with it too.</span>
                </label>
              )}
              <label>
                Department
                {notStaff ? (
                  <select value={newDepartment} onChange={(e) => setNewDepartment(e.target.value)}>
                    <option value="">No department</option>
                    {departments.map((d) => <option key={d} value={d}>{d}</option>)}
                  </select>
                ) : (
                  <input value={employee?.department || "None"} disabled />
                )}
                <span className="hint">{notStaff ? "Optional. One of the staff list's departments." : "From the staff list."}</span>
              </label>
              <label>
                Username
                <input
                  value={form.username}
                  required
                  pattern="[A-Za-z0-9._\-]{3,100}"
                  title="3–100 letters, digits, dots, underscores or dashes"
                  onChange={(e) => setForm({ ...form, username: e.target.value })}
                />
              </label>
              <label>
                Email
                {notStaff ? (
                  <input
                    type="email"
                    value={form.email}
                    onChange={(e) => setForm({ ...form, email: e.target.value.toLowerCase() })}
                    placeholder={`name@${EMAIL_DOMAIN}`}
                    pattern={EMAIL_PATTERN}
                    title={`Use a company address ending in @${EMAIL_DOMAIN}`}
                    required
                  />
                ) : (
                  <input value={employee?.email ?? "None"} disabled />
                )}
                <span className="hint">
                  {notStaff
                    ? `Company address only (@${EMAIL_DOMAIN}).`
                    : employee?.email
                      ? "From the staff list."
                      : "No email on the staff list for this employee. The account is made without one; you pass the sign-in details on yourself."}
                </span>
              </label>
            </>
          )}
          <label className="span-2">
            Initial password
            <PasswordInput
              value={form.password}
              onChange={(v) => setForm({ ...form, password: v })}
              onGenerate={() => setForm({ ...form, password: generatePassword() })}
              minLength={8}
              maxLength={72}
              required
            />
            <span className="hint">It's emailed to them with their username (when they have an email and mail is set up). It's temporary: they must choose their own the first time they sign in.</span>
          </label>
          <div className="span-2">
            <div className="label">System access <span className="muted small">(optional; you can change it later)</span></div>
            {!systems && <Spinner />}
            {systems?.length === 0 && <p className="muted small">No systems registered yet.</p>}
            {systems?.filter((a) => a.roles.length > 0).map((a) => (
              <section key={a.id} className={`access-block${a.roles.some((r) => roleIds.has(r.id)) ? " granted" : ""}`}>
                <div className="access-title">
                  <Avatar name={a.name} size={24} square />
                  <strong>{a.name}</strong>
                  {!a.is_active && <Badge tone="red">System disabled</Badge>}
                </div>
                <div className="role-grid">
                  {a.roles.map((role) => (
                    <label key={role.id} className={`role-tile${roleIds.has(role.id) ? " on" : ""}`}>
                      <input type="checkbox" checked={roleIds.has(role.id)} onChange={() => toggleRole(role.id)} />
                      <span>
                        <span className="role-name">{role.name}</span>
                        {role.description && <span className="role-desc">{role.description}</span>}
                      </span>
                    </label>
                  ))}
                </div>
              </section>
            ))}
            <span className="hint">The welcome email lists these systems with their links.</span>
          </div>
          <label className="check span-2">
            <input type="checkbox" checked={form.is_admin} onChange={(e) => setForm({ ...form, is_admin: e.target.checked })} />
            <span>
              Portal administrator
              <span className="hint">Can manage all users, systems and roles.</span>
            </span>
          </label>
        </form>
      </Modal>
      <Modal
        open={!!created}
        title="Account created"
        onClose={closeCreated}
        footer={<button className="btn primary" onClick={closeCreated}>Done</button>}
      >
        {created && (
          <div className="stack">
            <p className="muted small"><strong>{created.user.full_name || created.user.username}</strong> has no email, so nothing was sent.</p>
            <SignInDetails username={created.user.username} employeeNo={created.user.employee_no ?? null} password={created.password} />
          </div>
        )}
      </Modal>

      <IntegrationStrip />
    </>
  );
}
