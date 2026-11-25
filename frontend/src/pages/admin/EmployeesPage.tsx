import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage, type Employee, type StaffPreview, type StaffRow, type StaffUpload, type User } from "../../api";
import { useFeedback } from "../../components/feedback";
import Icon from "../../components/Icon";
import { Alert, Badge, EmptyState, Modal, PageHeader, Spinner, TimeAgo } from "../../components/ui";

const FILTERS = {
  all: "All",
  account: "Has account",
  no_account: "No account",
  left: "No longer on the list",
} as const;
type FilterId = keyof typeof FILTERS;

const FIELD_LABELS: Record<string, string> = {
  name: "Name",
  position: "Position",
  department: "Department",
  sub_department: "Sub department",
  work_location: "Work location",
  old_employee_no: "Old Employee No.",
  email: "Email",
  on_list: "Staff list",
};

function fieldLabel(field: string): string {
  return FIELD_LABELS[field] ?? field.replace(/_/g, " ");
}

/** A changed value as text; a returning employee (field on_list) reads "Left" to "Back on the list". */
function changeValue(field: string, value: string | null): string {
  if (field === "on_list") {
    const v = (value ?? "").toLowerCase();
    return v === "left" || v === "false" ? "Left" : "Back on the list";
  }
  return value || "(none)";
}

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <div className="card flush" style={{ marginTop: 16 }}>
      <div className="card-pad">
        <div className="card-header">
          <h2>{title}{count !== undefined && <span className="muted"> ({count})</span>}</h2>
        </div>
      </div>
      {children}
    </div>
  );
}

function Table({ head, children }: { head: string[]; children: ReactNode }) {
  return (
    <div className="table-wrap">
      <table className="table">
        <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

const rowKey = (r: StaffRow) => r.employee_no;

export default function EmployeesPage() {
  const { toast, confirm } = useFeedback();
  const fileInput = useRef<HTMLInputElement>(null);

  // Upload -> preview -> save
  const [preview, setPreview] = useState<StaffPreview | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadError, setUploadError] = useState("");
  // After saving: linked accounts whose name or email differs from the list, to update one by one.
  const [differs, setDiffs] = useState<StaffPreview["linked_accounts_differ"]>([]);
  const [updating, setUpdating] = useState<string | null>(null);

  // The list
  const [employees, setEmployees] = useState<Employee[] | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<FilterId>("all");
  const [error, setError] = useState("");

  const [leavers, setLeavers] = useState<Employee[] | null>(null);
  const [unlinked, setUnlinked] = useState<User[] | null>(null);
  const [uploads, setUploads] = useState<StaffUpload[] | null>(null);

  // Link / mark-as-not-staff dialogs
  const [linking, setLinking] = useState<User | null>(null);
  const [marking, setMarking] = useState<User | null>(null);

  const loadList = useCallback(() => {
    api
      .get<Employee[]>(`/api/admin/employees?filter=${filter}${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ""}`)
      .then(setEmployees)
      .catch((e) => setError(errorMessage(e)));
  }, [filter, q]);

  const loadSide = useCallback(() => {
    Promise.all([
      api.get<Employee[]>("/api/admin/employees/leavers"),
      api.get<User[]>("/api/admin/employees/unlinked-accounts"),
      api.get<StaffUpload[]>("/api/admin/employees/uploads"),
    ])
      .then(([l, u, up]) => {
        setLeavers(l);
        setUnlinked(u);
        setUploads(up);
      })
      .catch((e) => setError(errorMessage(e)));
  }, []);

  useEffect(() => {
    const t = setTimeout(loadList, 200);
    return () => clearTimeout(t);
  }, [loadList]);
  useEffect(loadSide, [loadSide]);

  async function handleFile(file: File | undefined) {
    if (!file) return;
    setUploadError("");
    setDiffs([]);
    setUploading(true);
    try {
      setPreview(await api.upload<StaffPreview>("/api/admin/employees/preview", file));
    } catch (err) {
      setPreview(null);
      setUploadError(errorMessage(err));
    } finally {
      setUploading(false);
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function handleSave() {
    if (!preview) return;
    setSaving(true);
    setUploadError("");
    try {
      await api.post("/api/admin/employees/import", {
        file_name: preview.file_name,
        rows: preview.rows,
        problem_nos: preview.problems.map((p) => p.employee_no),
      });
      toast(`Staff list saved: ${preview.added.length} added, ${new Set(preview.changed.map((c) => c.employee_no)).size} changed, ${preview.left.length} left.`);
      setDiffs(preview.linked_accounts_differ);
      setPreview(null);
      loadList();
      loadSide();
    } catch (err) {
      setUploadError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function updateAccount(d: StaffPreview["linked_accounts_differ"][number]) {
    const key = `${d.user_id}:${d.field}`;
    setUpdating(key);
    try {
      await api.patch(`/api/admin/users/${d.user_id}`, d.field === "email" ? { email: d.list_value } : { full_name: d.list_value });
      setDiffs((list) => list.filter((x) => `${x.user_id}:${x.field}` !== key));
      toast(`${d.username} updated.`);
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setUpdating(null);
    }
  }

  async function disableLeaver(e: Employee) {
    if (e.user_id === null) return;
    const ok = await confirm({
      title: "Disable account",
      message: <>Disable <strong>{e.username}</strong> ({e.name}, {e.employee_no})? They will no longer be able to sign in.</>,
      confirmLabel: "Disable",
      danger: true,
    });
    if (!ok) return;
    try {
      await api.patch(`/api/admin/users/${e.user_id}`, { is_active: false });
      toast(`${e.username} disabled.`);
      loadList();
      loadSide();
    } catch (err) {
      toast(errorMessage(err), "error");
    }
  }

  const changedCount = preview ? new Set(preview.changed.map((c) => c.employee_no)).size : 0;
  const noChanges = !!preview && preview.added.length === 0 && preview.changed.length === 0 && preview.left.length === 0;

  return (
    <>
      <PageHeader
        title="Employees"
        subtitle="The staff list HR sends. Accounts belong to employees on this list."
        actions={
          <>
            <input
              ref={fileInput}
              type="file"
              accept=".xlsx,.csv"
              hidden
              onChange={(e) => handleFile(e.target.files?.[0])}
            />
            <button className="btn primary" disabled={uploading || saving} onClick={() => fileInput.current?.click()}>
              <Icon name="plus" /> {uploading ? "Reading file…" : "Upload staff list"}
            </button>
          </>
        }
      />
      <Alert>{error}</Alert>
      <Alert>{uploadError}</Alert>

      {preview && (
        <div className="card" style={{ marginBottom: 20 }}>
          <div className="card-header">
            <div>
              <h2>Review {preview.file_name}</h2>
              <p className="muted small">Nothing is saved until you press Save.</p>
            </div>
            <div className="row">
              <button className="btn" onClick={() => setPreview(null)} disabled={saving}>Cancel</button>
              <button className="btn primary" onClick={handleSave} disabled={saving}>{saving ? "Saving…" : "Save"}</button>
            </div>
          </div>
          <div className="row">
            <Badge>{preview.total} employees in the file</Badge>
            <Badge tone="green">{preview.added.length} new</Badge>
            <Badge tone="blue">{changedCount} changed</Badge>
            <Badge tone="amber">{preview.left.length} no longer on the list</Badge>
            <Badge tone={preview.problems.length ? "red" : "neutral"}>{preview.problems.length} with problems</Badge>
            <Badge>{preview.linked_accounts_differ.length} linked accounts differ</Badge>
          </div>
          {noChanges && preview.problems.length === 0 && <p className="muted" style={{ marginTop: 12 }}>No changes: the staff list already matches this file.</p>}
          {preview.problems.length > 0 && (
            <p className="muted small" style={{ marginTop: 12 }}>Employees with problems are left as they are; fix the file and upload it again for them.</p>
          )}

          {preview.added.length > 0 && (
            <Section title="New employees" count={preview.added.length}>
              <Table head={["Employee No.", "Name", "Department", "Position", "Email"]}>
                {preview.added.map((r) => (
                  <tr key={rowKey(r)}>
                    <td className="nowrap">{r.employee_no}</td>
                    <td>{r.name}</td>
                    <td className="muted">{r.department}</td>
                    <td className="muted">{r.position}</td>
                    <td className="muted">{r.email || "(none)"}</td>
                  </tr>
                ))}
              </Table>
            </Section>
          )}
          {preview.changed.length > 0 && (
            <Section title="Changed" count={preview.changed.length}>
              <Table head={["Employee No.", "Name", "What", "Was", "Now"]}>
                {preview.changed.map((c, i) => (
                  <tr key={`${c.employee_no}-${c.field}-${i}`}>
                    <td className="nowrap">{c.employee_no}</td>
                    <td>{c.name}</td>
                    <td>{fieldLabel(c.field)}</td>
                    <td className="muted">{changeValue(c.field, c.old)}</td>
                    <td>{changeValue(c.field, c.new)}</td>
                  </tr>
                ))}
              </Table>
            </Section>
          )}
          {preview.left.length > 0 && (
            <Section title="No longer on the list" count={preview.left.length}>
              <p className="muted small" style={{ padding: "0 22px 12px" }}>
                These are only flagged. An account stays enabled until you disable it under Leavers to review.
              </p>
              <Table head={["Employee No.", "Name", "Department", "Account"]}>
                {preview.left.map((e) => (
                  <tr key={e.employee_no}>
                    <td className="nowrap">{e.employee_no}</td>
                    <td>{e.name}</td>
                    <td className="muted">{e.department}</td>
                    <td className="muted">{e.username ? `${e.username}${e.user_active ? "" : " (disabled)"}` : "No account"}</td>
                  </tr>
                ))}
              </Table>
            </Section>
          )}
          {preview.problems.length > 0 && (
            <Section title="Problems" count={preview.problems.length}>
              <Table head={["Row", "Employee No.", "Problem"]}>
                {preview.problems.map((p, i) => (
                  <tr key={`${p.row}-${i}`}>
                    <td className="nowrap">{p.row}</td>
                    <td className="nowrap">{p.employee_no || "(none)"}</td>
                    <td>{p.message}</td>
                  </tr>
                ))}
              </Table>
            </Section>
          )}
          {preview.linked_accounts_differ.length > 0 && (
            <Section title="Linked accounts that differ" count={preview.linked_accounts_differ.length}>
              <p className="muted small" style={{ padding: "0 22px 12px" }}>You can update these accounts after saving.</p>
              <Table head={["Account", "What", "Account has", "List says"]}>
                {preview.linked_accounts_differ.map((d) => (
                  <tr key={`${d.user_id}:${d.field}`}>
                    <td>{d.username}</td>
                    <td>{fieldLabel(d.field)}</td>
                    <td className="muted">{d.account_value || "(none)"}</td>
                    <td>{d.list_value || "(none)"}</td>
                  </tr>
                ))}
              </Table>
            </Section>
          )}
        </div>
      )}

      {differs.length > 0 && (
        <Section title="Linked accounts that differ from the list" count={differs.length}>
          <Table head={["Account", "What", "Account has", "List says", ""]}>
            {differs.map((d) => {
              const key = `${d.user_id}:${d.field}`;
              return (
                <tr key={key}>
                  <td><Link to={`/admin/users/${d.user_id}`}>{d.username}</Link></td>
                  <td>{fieldLabel(d.field)}</td>
                  <td className="muted">{d.account_value || "(none)"}</td>
                  <td>{d.list_value || "(none)"}</td>
                  <td>
                    <button
                      className="btn small"
                      disabled={updating === key || !d.list_value}
                      title={d.list_value ? undefined : "The list has no value to copy"}
                      onClick={() => updateAccount(d)}
                    >
                      {updating === key ? "Updating…" : "Update account"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </Table>
        </Section>
      )}

      {leavers && leavers.length > 0 && (
        <Section title="Leavers to review" count={leavers.length}>
          <p className="muted small" style={{ padding: "0 22px 12px" }}>
            No longer on the staff list but their account is still enabled. Nothing is disabled automatically.
          </p>
          <Table head={["Employee No.", "Name", "Account", ""]}>
            {leavers.map((e) => (
              <tr key={e.employee_no}>
                <td className="nowrap">{e.employee_no}</td>
                <td>{e.name}<div className="muted small">{e.department}</div></td>
                <td>{e.user_id !== null ? <Link to={`/admin/users/${e.user_id}`}>{e.username}</Link> : null}</td>
                <td><button className="btn small danger" onClick={() => disableLeaver(e)}>Disable</button></td>
              </tr>
            ))}
          </Table>
        </Section>
      )}

      {unlinked && unlinked.length > 0 && (
        <Section title="Accounts not linked to an employee" count={unlinked.length}>
          <Table head={["Account", "Email", ""]}>
            {unlinked.map((u) => (
              <tr key={u.id}>
                <td>
                  <Link to={`/admin/users/${u.id}`}>{u.full_name || u.username}</Link>
                  {u.full_name && <div className="muted small">{u.username}</div>}
                </td>
                <td className="muted">{u.email}</td>
                <td>
                  <div className="row">
                    <button className="btn small" onClick={() => setLinking(u)}>Link to employee</button>
                    <button className="btn small" onClick={() => setMarking(u)}>Mark as not on the staff list</button>
                  </div>
                </td>
              </tr>
            ))}
          </Table>
        </Section>
      )}

      <div className="card flush" style={{ marginTop: 16 }}>
        <div className="toolbar">
          <div className="segmented">
            {(Object.keys(FILTERS) as FilterId[]).map((id) => (
              <button key={id} className={filter === id ? "active" : ""} onClick={() => setFilter(id)}>{FILTERS[id]}</button>
            ))}
          </div>
          <div className="search-box">
            <Icon name="search" />
            <input placeholder="Search name, Employee No. or department…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        {!employees && !error && <Spinner />}
        {employees && employees.length === 0 && (
          <EmptyState icon="users" title="No employees found">
            {q || filter !== "all" ? "Try a different search or filter." : "Upload the staff list to get started."}
          </EmptyState>
        )}
        {employees && employees.length > 0 && (
          <>
            <div className="table-wrap">
              <table className="table hover">
                <thead>
                  <tr><th>Employee No.</th><th>Name</th><th>Department</th><th className="hide-md">Position</th><th>Account</th></tr>
                </thead>
                <tbody>
                  {employees.map((e) => (
                    <tr key={e.employee_no}>
                      <td className="nowrap">{e.employee_no}</td>
                      <td>
                        {e.name} {!e.on_list && <Badge tone="amber">Left</Badge>}
                        {e.email && <div className="muted small">{e.email}</div>}
                      </td>
                      <td className="muted">{e.department}</td>
                      <td className="muted hide-md">{e.position}</td>
                      <td>
                        {e.user_id !== null ? (
                          <Link to={`/admin/users/${e.user_id}`}>{e.username}</Link>
                        ) : (
                          <span className="muted small">No account</span>
                        )}
                        {e.user_id !== null && e.user_active === false && <> <Badge tone="red">Disabled</Badge></>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {employees.length >= 1000 && <p className="muted small" style={{ padding: "12px 22px" }}>Showing the first 1000. Search to narrow the list.</p>}
          </>
        )}
      </div>

      <Section title="Last uploads">
        {!uploads ? (
          <Spinner />
        ) : uploads.length === 0 ? (
          <EmptyState icon="inbox" title="No uploads yet" />
        ) : (
          <Table head={["When", "By", "File", "Employees", "Added", "Changed", "Left", "Problems"]}>
            {uploads.map((u) => (
              <tr key={u.id}>
                <td className="nowrap muted"><TimeAgo value={u.uploaded_at} /></td>
                <td>{u.uploaded_by}</td>
                <td className="muted">{u.file_name}</td>
                <td>{u.total}</td>
                <td>{u.added}</td>
                <td>{u.changed}</td>
                <td>{u.left}</td>
                <td>{u.problems}</td>
              </tr>
            ))}
          </Table>
        )}
      </Section>

      {linking && <LinkDialog user={linking} onClose={() => setLinking(null)} onDone={() => { setLinking(null); loadList(); loadSide(); }} />}
      {marking && <NotStaffDialog user={marking} onClose={() => setMarking(null)} onDone={() => { setMarking(null); loadSide(); }} />}
    </>
  );
}

function LinkDialog({ user, onClose, onDone }: { user: User; onClose: () => void; onDone: () => void }) {
  const { toast } = useFeedback();
  const [q, setQ] = useState(user.full_name || "");
  const [results, setResults] = useState<Employee[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      api
        .get<Employee[]>(`/api/admin/employees?filter=no_account${q.trim() ? `&q=${encodeURIComponent(q.trim())}` : ""}`)
        .then((r) => setResults(r.filter((e) => e.on_list).slice(0, 30)))
        .catch((e) => setError(errorMessage(e)));
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  async function link(e: Employee) {
    setBusy(e.employee_no);
    setError("");
    try {
      await api.post(`/api/admin/users/${user.id}/employee`, { employee_no: e.employee_no });
      toast(`${user.username} linked to ${e.name}.`);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setBusy(null);
    }
  }

  return (
    <Modal open title={`Link ${user.username} to an employee`} width={640} onClose={onClose} footer={<button className="btn" onClick={onClose}>Close</button>}>
      <Alert>{error}</Alert>
      <p className="muted small">Employees on the list who have no account yet.</p>
      <div className="search-box" style={{ margin: "10px 0" }}>
        <Icon name="search" />
        <input autoFocus placeholder="Search name, Employee No. or department…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!results ? (
        <Spinner />
      ) : results.length === 0 ? (
        <p className="muted">Nobody matches.</p>
      ) : (
        <Table head={["Employee No.", "Name", ""]}>
          {results.map((e) => (
            <tr key={e.employee_no}>
              <td className="nowrap">{e.employee_no}</td>
              <td>{e.name}<div className="muted small">{e.department}</div></td>
              <td><button className="btn small" disabled={busy !== null} onClick={() => link(e)}>{busy === e.employee_no ? "Linking…" : "Link"}</button></td>
            </tr>
          ))}
        </Table>
      )}
    </Modal>
  );
}

function NotStaffDialog({ user, onClose, onDone }: { user: User; onClose: () => void; onDone: () => void }) {
  const { toast } = useFeedback();
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      await api.post(`/api/admin/users/${user.id}/employee`, { not_staff_reason: reason.trim() });
      toast(`${user.username} marked as not on the staff list.`);
      onDone();
    } catch (err) {
      setError(errorMessage(err));
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      title={`${user.username}: not on the staff list`}
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" form="not-staff" disabled={saving || !reason.trim()}>{saving ? "Saving…" : "Save"}</button>
        </>
      }
    >
      <form id="not-staff" onSubmit={submit}>
        <Alert>{error}</Alert>
        <label>
          Reason
          <input value={reason} autoFocus required maxLength={500} placeholder="e.g. Contractor, external auditor" onChange={(e) => setReason(e.target.value)} />
          <span className="hint">Why this person has an account but is not on the staff list.</span>
        </label>
      </form>
    </Modal>
  );
}
