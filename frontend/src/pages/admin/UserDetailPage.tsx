import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, EMAIL_DOMAIN, errorMessage, generatePassword, parseDate, type Application, type Employee, type UserDetail } from "../../api";
import { useAuth } from "../../auth";
import { EmployeePicker } from "../../components/EmployeePicker";
import { useFeedback } from "../../components/feedback";
import Icon from "../../components/Icon";
import { Alert, Avatar, Badge, HeroCard, Modal, PasswordInput, Spinner, StatusBadge, TimeAgo } from "../../components/ui";

export default function UserDetailPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user: me } = useAuth();
  const { toast, confirm } = useFeedback();
  const [user, setUser] = useState<UserDetail | null>(null);
  const [apps, setApps] = useState<Application[]>([]);
  const [error, setError] = useState("");

  const [profile, setProfile] = useState({ username: "", full_name: "", email: "", is_active: true, is_admin: false, password: "" });
  const [profileError, setProfileError] = useState("");
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [savingRoles, setSavingRoles] = useState(false);

  // The staff-list record for the linked employee (the account only carries a short version of it).
  const [employee, setEmployee] = useState<Employee | null>(null);
  const [linking, setLinking] = useState(false);
  const [pick, setPick] = useState<Employee | null>(null);
  const [notStaff, setNotStaff] = useState(false);
  const [reason, setReason] = useState("");
  const [linkError, setLinkError] = useState("");
  const [savingLink, setSavingLink] = useState(false);

  useEffect(() => {
    Promise.all([api.get<UserDetail>(`/api/admin/users/${id}`), api.get<Application[]>("/api/admin/applications")])
      .then(([u, a]) => {
        load(u);
        setApps(a);
      })
      .catch((e) => setError(errorMessage(e)));
  }, [id]);

  const employeeNo = user?.employee_no ?? null;
  useEffect(() => {
    setEmployee(null);
    if (!employeeNo) return;
    api
      .get<Employee[]>(`/api/admin/employees?q=${encodeURIComponent(employeeNo)}`)
      .then((list) => setEmployee(list.find((e) => e.employee_no === employeeNo) ?? null))
      .catch(() => setEmployee(null)); // the panel falls back to the short version on the account
  }, [employeeNo]);

  function openLink() {
    setPick(null);
    setNotStaff(false);
    setReason(user?.not_staff_reason ?? "");
    setLinkError("");
    setLinking(true);
  }

  async function saveLink(e: FormEvent) {
    e.preventDefault();
    if (!notStaff && !pick) {
      setLinkError("Choose an employee, or mark the account as not on the staff list.");
      return;
    }
    setLinkError("");
    setSavingLink(true);
    try {
      const u = await api.post<UserDetail>(`/api/admin/users/${id}/employee`, notStaff ? { not_staff_reason: reason } : { employee_no: pick!.employee_no });
      load(u);
      setLinking(false);
      toast(notStaff ? "Marked as not on the staff list" : `Linked to ${pick!.name}`);
    } catch (err) {
      setLinkError(errorMessage(err));
    } finally {
      setSavingLink(false);
    }
  }

  function load(u: UserDetail) {
    setUser(u);
    setProfile({ username: u.username, full_name: u.full_name, email: u.email ?? "", is_active: u.is_active, is_admin: u.is_admin, password: "" });
    setSelected(new Set(u.role_ids));
  }

  const roleLabel = useMemo(() => {
    const m = new Map<number, string>();
    apps.forEach((a) => a.roles.forEach((r) => m.set(r.id, `${a.name}: ${r.name}`)));
    return m;
  }, [apps]);

  const changes = useMemo(() => {
    if (!user) return { added: [] as number[], removed: [] as number[] };
    const orig = new Set(user.role_ids);
    return {
      added: [...selected].filter((r) => !orig.has(r)),
      removed: user.role_ids.filter((r) => !selected.has(r)),
    };
  }, [user, selected]);
  const dirty = changes.added.length + changes.removed.length > 0;

  async function saveProfile(e: FormEvent) {
    e.preventDefault();
    if (!user) return;
    setProfileError("");
    if (user.is_active && !profile.is_active) {
      const ok = await confirm({
        title: `Disable ${user.username}?`,
        message: "They'll be signed out of the portal and every system immediately, and won't be able to sign in until re-enabled.",
        confirmLabel: "Disable account",
        danger: true,
      });
      if (!ok) return;
    }
    const username = profile.username.trim();
    if (username !== user.username) {
      const ok = await confirm({
        title: `Change username to "${username}"?`,
        message: <>They'll sign in as <strong>{username}</strong> from now on; <strong>{user.username}</strong> stops working.</>,
        confirmLabel: "Change username",
      });
      if (!ok) return;
    }
    const { password, full_name, email, ...rest } = { ...profile, username };
    // An older account may have no name yet; it can still be saved without one.
    const body = { ...rest, ...(email.trim() ? { email: email.trim() } : {}), ...(full_name.trim() ? { full_name: full_name.trim() } : {}), ...(password ? { password } : {}) };
    try {
      const u = await api.patch<UserDetail>(`/api/admin/users/${id}`, body);
      load(u);
      toast(password ? "Saved. Password reset and all sessions signed out." : "Account saved");
    } catch (err) {
      setProfileError(errorMessage(err));
    }
  }

  async function saveRoles() {
    setSavingRoles(true);
    try {
      const u = await api.put<UserDetail>(`/api/admin/users/${id}/roles`, { role_ids: [...selected] });
      load(u);
      toast("Access updated. Systems pick it up at the user's next sign-in or token refresh.");
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setSavingRoles(false);
    }
  }

  async function deleteUser() {
    if (!user) return;
    const ok = await confirm({
      title: `Delete ${user.username}?`,
      message: <>This permanently removes the account and all of its system access. Consider <strong>disabling</strong> it instead to keep its history.</>,
      confirmLabel: "Delete user",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.del(`/api/admin/users/${id}`);
      toast(`${user.username} deleted`);
      navigate("/admin/users");
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  function toggle(roleId: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(roleId)) next.delete(roleId);
      else next.add(roleId);
      return next;
    });
  }

  if (error) return <Alert>{error}</Alert>;
  if (!user) return <div className="card"><Spinner /></div>;
  const isSelf = me?.id === user.id;
  const name = user.full_name || user.username;
  const systemsWithAccess = apps.filter((a) => a.roles.some((r) => selected.has(r.id))).length;

  return (
    <div className={dirty ? "has-save-bar" : ""}>
      <div className="back"><Link to="/admin/users"><Icon name="arrowLeft" size={14} /> Users</Link></div>
      <HeroCard
        avatar={<Avatar name={name} size={84} />}
        title={name}
        badges={<>
          <StatusBadge active={user.is_active} />
          {user.must_change_password && <Badge tone="amber" dot>Must set password</Badge>}
          {user.is_admin && <Badge tone="blue">Admin</Badge>}
          {isSelf && <Badge>You</Badge>}
        </>}
        meta={<>
          <span><Icon name="user" size={14} /> {user.username}</span>
          <span><Icon name="mail" size={14} /> {user.email ?? "No email"}</span>
          {user.employee_no && <span><Icon name="briefcase" size={14} /> {user.employee_no}</span>}
          <span><Icon name="clock" size={14} /> Last sign-in <TimeAgo value={user.last_login_at} /></span>
        </>}
        stats={[
          { label: "Applications", value: <>{systemsWithAccess}<small> / {apps.length}</small></> },
          { label: "Roles", value: user.role_ids.length },
          { label: "Created", value: parseDate(user.created_at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) },
          { label: "Status", value: user.is_active ? "Active" : "Disabled" },
        ]}
      />

      <div className="detail-grid">
        <div className="card">
          <div className="card-header">
            <div>
              <h2>System access</h2>
              <p className="muted small">
                Has access to {systemsWithAccess} of {apps.length} system{apps.length === 1 ? "" : "s"}. A user can sign in to a system only if they hold at least one of its roles.
              </p>
            </div>
          </div>
          {!user.email && (
            <Alert kind="info">This account has no email. A system that identifies people by email (e.g. PAF) may not recognise them.</Alert>
          )}
          {apps.length === 0 && <p className="muted">No systems registered yet. <Link to="/admin/applications">Register one</Link>.</p>}
          {apps.map((app) => {
            const count = app.roles.filter((r) => selected.has(r.id)).length;
            return (
              <section key={app.id} className={`access-block${count ? " granted" : ""}`}>
                <div className="access-title">
                  <Avatar name={app.name} size={28} square />
                  <Link to={`/admin/applications/${app.id}`}>{app.name}</Link>
                  {count ? <Badge tone="green">{count} role{count === 1 ? "" : "s"}</Badge> : <Badge>No access</Badge>}
                  {!app.is_active && <Badge tone="red">System disabled</Badge>}
                </div>
                {app.roles.length === 0 ? (
                  <p className="muted small">This system has no roles defined yet.</p>
                ) : (
                  <div className="role-grid">
                    {app.roles.map((role) => (
                      <label key={role.id} className={`role-tile${selected.has(role.id) ? " on" : ""}`}>
                        <input type="checkbox" checked={selected.has(role.id)} onChange={() => toggle(role.id)} />
                        <span>
                          <span className="role-name">{role.name}</span>
                          {role.description && <span className="role-desc">{role.description}</span>}
                        </span>
                      </label>
                    ))}
                  </div>
                )}
                <EffectivePermissions app={app} saved={new Set(user.role_ids)} selected={selected} />
              </section>
            );
          })}
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-header">
              <h2>Employee</h2>
              <button className="btn small" onClick={openLink}>{user.employee_no || user.not_staff_reason ? "Change" : "Link to employee"}</button>
            </div>
            {user.employee_no ? (
              <>
                {(employee ? !employee.on_list : user.employee?.on_list === false) && (
                  <p><Badge tone="red">No longer on the staff list</Badge></p>
                )}
                <dl className="facts">
                  <dt>Employee No.</dt><dd>{user.employee_no}</dd>
                  <dt>Name</dt><dd>{employee?.name ?? user.employee?.name ?? "—"}</dd>
                  <dt>Department</dt><dd>{(employee?.department ?? user.employee?.department) || "—"}</dd>
                  <dt>Position</dt><dd>{(employee?.position ?? user.employee?.position) || "—"}</dd>
                  <dt>Sub-department</dt><dd>{employee ? employee.sub_department || "—" : "…"}</dd>
                  <dt>Work location</dt><dd>{employee ? employee.work_location || "—" : "…"}</dd>
                </dl>
              </>
            ) : user.not_staff_reason ? (
              <p className="muted small"><strong>Not on the staff list.</strong> {user.not_staff_reason}</p>
            ) : (
              <p className="muted small">Not linked to the staff list yet.</p>
            )}
          </div>

          <form className="card" onSubmit={saveProfile}>
            <h2>Account</h2>
            <Alert>{profileError}</Alert>
            <label>
              Username
              <input
                value={profile.username}
                onChange={(e) => setProfile({ ...profile, username: e.target.value })}
                required
                pattern="[A-Za-z0-9._\-]{3,100}"
                title="3–100 letters, digits, dots, underscores or dashes"
              />
              <span className="hint">What they sign in with. Changing it doesn't sign them out.</span>
            </label>
            <label>
              Full name
              <input value={profile.full_name} onChange={(e) => setProfile({ ...profile, full_name: e.target.value })} maxLength={255} placeholder="e.g. Mya Thida" />
              <span className="hint">Shown in the portal, and sent to systems as the person's name.</span>
            </label>
            <label>
              Email
              <input type="email" value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} required={!!user.email} />
              <span className="hint">{user.email ? "A new address must end in @" + EMAIL_DOMAIN + "." : "None yet. An address ending in @" + EMAIL_DOMAIN + " can be added."}</span>
            </label>
            <label>
              Reset password
              <PasswordInput
                value={profile.password}
                onChange={(v) => setProfile({ ...profile, password: v })}
                onGenerate={() => setProfile({ ...profile, password: generatePassword() })}
                minLength={8}
                maxLength={72}
              />
              <span className="hint">Leave blank to keep the current password. Resetting signs the user out everywhere, and they must choose a new one at their next sign-in.</span>
            </label>
            <label className="switch">
              <input type="checkbox" checked={profile.is_active} disabled={isSelf} onChange={(e) => setProfile({ ...profile, is_active: e.target.checked })} />
              <span className="switch-track" />
              <span>Account active{isSelf && <span className="hint">You can't disable your own account.</span>}</span>
            </label>
            <label className="switch">
              <input type="checkbox" checked={profile.is_admin} disabled={isSelf} onChange={(e) => setProfile({ ...profile, is_admin: e.target.checked })} />
              <span className="switch-track" />
              <span>Portal administrator<span className="hint">Can manage all users, systems and roles.</span></span>
            </label>
            <button className="btn primary">Save account</button>
          </form>

          {!isSelf && (
            <div className="card danger-zone">
              <h2>Delete user</h2>
              <p className="muted small">Permanently removes the account and its access. The audit log keeps its history.</p>
              <button className="btn danger" onClick={deleteUser}><Icon name="trash" /> Delete {user.username}</button>
            </div>
          )}
        </div>
      </div>

      <Modal
        open={linking}
        title="Link to employee"
        onClose={() => setLinking(false)}
        footer={
          <>
            <button className="btn" onClick={() => setLinking(false)}>Cancel</button>
            <button className="btn primary" form="link-employee" disabled={savingLink}>{savingLink ? "Saving…" : "Save"}</button>
          </>
        }
      >
        <form id="link-employee" className="stack" onSubmit={saveLink}>
          <Alert>{linkError}</Alert>
          {notStaff ? (
            <label>
              Why are they not on the staff list?
              <input value={reason} required autoFocus maxLength={500} placeholder="e.g. Contractor, external auditor" onChange={(e) => setReason(e.target.value)} />
              {!user.email && <span className="hint">This account has no email, so it must stay linked to an employee.</span>}
            </label>
          ) : (
            <div>
              <div className="label">Employee</div>
              <EmployeePicker value={pick} onChange={setPick} autoFocus />
            </div>
          )}
          <label className="check">
            <input type="checkbox" checked={notStaff} onChange={(e) => { setNotStaff(e.target.checked); setPick(null); }} />
            <span>Not on the staff list</span>
          </label>
        </form>
      </Modal>

      {dirty && (
        <div className="save-bar">
          <div className="save-bar-changes">
            <strong>Unsaved access changes</strong>
            <div className="chips">
              {changes.added.map((r) => <Badge key={r} tone="green">+ {roleLabel.get(r)}</Badge>)}
              {changes.removed.map((r) => <Badge key={r} tone="red">− {roleLabel.get(r)}</Badge>)}
            </div>
          </div>
          <div className="row">
            <button className="btn ghost" onClick={() => setSelected(new Set(user.role_ids))}>Discard</button>
            <button className="btn primary" onClick={saveRoles} disabled={savingRoles}>{savingRoles ? "Saving…" : "Save access"}</button>
          </div>
        </div>
      )}
    </div>
  );
}

function EffectivePermissions({ app, saved, selected }: { app: Application; saved: Set<number>; selected: Set<number> }) {
  if (app.permissions.length === 0) return null;
  const grants = (roles: Set<number>) =>
    new Set(app.roles.filter((r) => roles.has(r.id)).flatMap((r) => r.permission_ids));
  const before = grants(saved);
  const after = grants(selected);
  const shown = app.permissions.filter((p) => before.has(p.id) || after.has(p.id));
  return (
    <div className="effective">
      <span className="muted small">Can do:</span>
      {shown.length === 0 && <span className="muted small">nothing</span>}
      {shown.map((p) => {
        const tone = after.has(p.id) && !before.has(p.id) ? "green" : !after.has(p.id) ? "red" : "neutral";
        return (
          <Badge key={p.id} tone={tone} title={p.description}>
            {tone === "green" ? "+ " : tone === "red" ? "− " : ""}{p.name}
          </Badge>
        );
      })}
    </div>
  );
}
