import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage, generatePassword, type AccessRequest, type UserListItem } from "../../api";
import { suggestUsername } from "../../username";
import { SignInDetails } from "../../components/EmployeePicker";
import { useFeedback } from "../../components/feedback";
import Icon from "../../components/Icon";
import { Alert, Avatar, Badge, EmptyState, Modal, PageHeader, PasswordInput, Spinner, TimeAgo } from "../../components/ui";
import { Stat } from "../../components/Stat";

/** Tells the sidebar to refresh its open-requests count. */
export const REQUESTS_CHANGED = "access-requests-changed";

const FILTERS = {
  open: { label: "Open", match: (r: AccessRequest) => r.status === "open" },
  approved: { label: "Approved", match: (r: AccessRequest) => r.status === "approved" },
  declined: { label: "Declined", match: (r: AccessRequest) => r.status === "declined" },
  all: { label: "All", match: () => true },
} as const;
type FilterId = keyof typeof FILTERS;

const STATUS_TONE = { open: "amber", approved: "green", declined: "neutral" } as const;

/** A username suggestion from the email: the part before @, with only the allowed characters. */

/** Who a request is from: the staff list name and number, else the email. */
function who(r: AccessRequest): string {
  return r.employee_name ? `${r.employee_name} (${r.employee_no})` : r.email ?? r.employee_no ?? "";
}

export default function AccessRequestsPage() {
  const { toast } = useFeedback();
  const [requests, setRequests] = useState<AccessRequest[] | null>(null);
  const [filter, setFilter] = useState<FilterId>("open");
  const [error, setError] = useState("");

  const [approving, setApproving] = useState<AccessRequest | null>(null);
  const [form, setForm] = useState({ role_id: "", username: "", password: "" });
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState(false);
  // A new account made for someone with no email: its sign-in details are shown once.
  const [created, setCreated] = useState<{ username: string; employeeNo: string | null; name: string; password: string } | null>(null);
  const [declining, setDeclining] = useState<AccessRequest | null>(null);
  const [reason, setReason] = useState("");

  async function refresh() {
    setRequests(await api.get<AccessRequest[]>("/api/admin/access-requests"));
    window.dispatchEvent(new Event(REQUESTS_CHANGED));
  }

  useEffect(() => {
    refresh().catch((e) => setError(errorMessage(e)));
  }, []);

  function openApprove(r: AccessRequest) {
    const suggested = r.user_id ? "" : suggestUsername(r.employee_name ?? "", r.employee_no);
    setForm({ role_id: r.roles.length === 1 ? String(r.roles[0].id) : "", username: suggested, password: "" });
    setFormError("");
    setApproving(r);
    if (suggested && !/^\d{8}$/.test(suggested)) {
      // Add a number if someone already has that name as their username (only while the admin hasn't changed it).
      api
        .get<UserListItem[]>(`/api/admin/users?q=${encodeURIComponent(suggested)}`)
        .then((list) => {
          const free = suggestUsername(r.employee_name ?? "", r.employee_no, list.map((u) => u.username));
          setForm((f) => (f.username === suggested ? { ...f, username: free } : f));
        })
        .catch(() => {}); // the suggestion stays; saving reports a taken name
    }
  }

  async function handleApprove(e: FormEvent) {
    e.preventDefault();
    if (!approving) return;
    setFormError("");
    setSaving(true);
    try {
      const body = approving.user_id
        ? { role_id: Number(form.role_id) }
        : { role_id: Number(form.role_id), username: form.username, password: form.password };
      const done = await api.post<AccessRequest>(`/api/admin/access-requests/${approving.id}/approve`, body);
      const told = approving.user_id
        ? done.emailed ? "They're emailed." : "Mail isn't set up: let them know yourself."
        : done.emailed
          ? "Their sign-in details and temporary password are emailed to them."
          : "Mail isn't set up: give them their username and temporary password yourself.";
      if (!approving.user_id && !approving.email) {
        setCreated({ username: done.username ?? form.username, employeeNo: approving.employee_no, name: approving.employee_name ?? "", password: form.password });
        toast(`${done.username} created with access to ${done.application_name}.`);
      } else {
        toast(`${done.username} ${approving.user_id ? "now has" : "created with"} access to ${done.application_name}. ${told}`);
      }
      setApproving(null);
      await refresh();
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleDecline(e: FormEvent) {
    e.preventDefault();
    if (!declining) return;
    setSaving(true);
    try {
      const done = await api.post<AccessRequest>(`/api/admin/access-requests/${declining.id}/decline`, { reason });
      toast(done.emailed
        ? `Request declined. ${who(declining)} is emailed${reason.trim() ? " with your reason" : ""}.`
        : "Request declined. Mail isn't set up, so they aren't emailed.");
      setDeclining(null);
      await refresh();
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setSaving(false);
    }
  }

  const shown = requests?.filter(FILTERS[filter].match) ?? [];
  const count = (status: AccessRequest["status"]) => requests?.filter((r) => r.status === status).length ?? 0;

  return (
    <>
      <PageHeader
        title="Access Requests"
        subtitle="People asking for access from the sign-in page. Approve to create their account (if needed) and give a role."
      />
      <Alert>{error}</Alert>

      <div className="stats stagger">
        <Stat icon="clock" label="Waiting for review" value={count("open")} sub="open requests" tone="amber" />
        <Stat icon="check" label="Approved" value={count("approved")} sub="access granted" tone="green" />
        <Stat icon="ban" label="Declined" value={count("declined")} sub="closed without access" tone="red" />
        <Stat icon="fileText" label="All requests" value={requests?.length ?? 0} sub="since the portal started" />
      </div>

      <div className="card flush">
        <div className="toolbar">
          <div className="segmented">
            {(Object.keys(FILTERS) as FilterId[]).map((id) => (
              <button key={id} className={filter === id ? "active" : ""} onClick={() => setFilter(id)}>
                {FILTERS[id].label}
                {requests && <span className="count">{requests.filter(FILTERS[id].match).length}</span>}
              </button>
            ))}
          </div>
        </div>

        {!requests && !error && <Spinner />}
        {requests && shown.length === 0 && (
          <EmptyState icon="inbox" title={filter === "open" ? "No open requests" : "No requests here"} />
        )}
        {shown.length > 0 && (
          <div className="table-wrap">
            <table className="table stack-sm">
              <thead>
                <tr><th>Requested by</th><th>Application</th><th>Account</th><th className="hide-md">Requested</th><th>Status</th><th /></tr>
              </thead>
              <tbody>
                {shown.map((r) => {
                  const person = r.employee_name ?? r.email?.split("@")[0] ?? r.employee_no ?? "";
                  return (
                  <tr key={r.id} className={r.status === "open" ? "row-open" : ""}>
                    <td>
                      <div className="person">
                        <Avatar name={person} size={34} />
                        <div>
                          <div className="person-name">{person}</div>
                          {r.employee_no && <div className="muted small">{r.employee_no}{r.department && <> · {r.department}</>}</div>}
                          {r.email && <div className="muted small req-email">{r.email}</div>}
                        </div>
                      </div>
                    </td>
                    <td>
                      <div className="row" style={{ flexWrap: "nowrap" }}>
                        <Avatar name={r.application_name} size={28} square />
                        <strong>{r.application_name}</strong>
                      </div>
                    </td>
                    <td>
                      {r.user_id ? (
                        <>
                          <Link to={`/admin/users/${r.user_id}`}>{r.username}</Link>{" "}
                          {r.user_active === false && <Badge tone="red">Disabled</Badge>}
                          {r.current_roles.length > 0 && <div className="muted small">Has: {r.current_roles.join(", ")}</div>}
                        </>
                      ) : (
                        <span className="muted small">No account yet</span>
                      )}
                    </td>
                    <td className="muted nowrap hide-md"><TimeAgo value={r.created_at} /></td>
                    <td>
                      <Badge tone={STATUS_TONE[r.status]} dot>{r.status[0].toUpperCase() + r.status.slice(1)}</Badge>
                      {r.handled_by && <div className="muted small">by {r.handled_by}</div>}
                      {r.reason && <div className="muted small" title={r.reason}>Reason: {r.reason}</div>}
                    </td>
                    <td className="nowrap">
                      {r.status === "open" && (
                        <div className="row">
                          <button className="btn primary small" onClick={() => openApprove(r)}><Icon name="check" size={14} /> Approve</button>
                          <button className="btn small" onClick={() => { setReason(""); setDeclining(r); }}><Icon name="x" size={14} /> Decline</button>
                        </div>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal
        open={!!approving}
        title={`Approve access to ${approving?.application_name ?? ""}`}
        onClose={() => setApproving(null)}
        footer={
          <>
            <button className="btn" onClick={() => setApproving(null)}>Cancel</button>
            <button className="btn primary" form="approve-request" disabled={saving}>
              {saving ? "Approving…" : approving?.user_id ? "Give access" : "Create user and give access"}
            </button>
          </>
        }
      >
        {approving && (
          <form id="approve-request" className="form-grid" onSubmit={handleApprove}>
            <div className="span-2"><Alert>{formError}</Alert></div>
            <p className="span-2 muted small">
              {approving.user_id ? (
                <>
                  <strong>{who(approving)}</strong> already has an account (<strong>{approving.username}</strong>). Choose the role to add.
                  {approving.user_active === false && " The account is disabled: turn it on from the user's page too."}
                </>
              ) : (
                <>There is no account for <strong>{who(approving)}</strong> yet. This creates it.{!approving.email && " They have no email on the staff list, so you pass their sign-in details on yourself."}</>
              )}
            </p>
            {!approving.user_id && (
              <>
                <label>
                  Full name
                  <input value={approving.employee_name ?? ""} disabled />
                  <span className="hint">From the staff list.</span>
                </label>
                <label>
                  Employee No.
                  <input value={approving.employee_no ?? ""} disabled />
                  <span className="hint">They can sign in with it too.</span>
                </label>
                <label className="span-2">
                  Department
                  <input value={approving.department || "None"} disabled />
                  <span className="hint">From the staff list.</span>
                </label>
                <label className="span-2">
                  Username
                  <input
                    value={form.username}
                    required
                    pattern="[A-Za-z0-9._\-]{3,100}"
                    title="3–100 letters, digits, dots, underscores or dashes"
                    onChange={(e) => setForm({ ...form, username: e.target.value })}
                  />
                </label>
                <label className="span-2">
                  Temporary password
                  <PasswordInput
                    value={form.password}
                    onChange={(v) => setForm({ ...form, password: v })}
                    onGenerate={() => setForm({ ...form, password: generatePassword() })}
                    minLength={8}
                    maxLength={72}
                    required
                  />
                  <span className="hint">It's emailed to them with what to sign in with (when they have an email and mail is set up). They choose their own the first time they sign in.</span>
                </label>
              </>
            )}
            <label className="span-2">
              Role in {approving.application_name}
              <select value={form.role_id} onChange={(e) => setForm({ ...form, role_id: e.target.value })} required>
                <option value="" disabled>{approving.roles.length ? "Choose a role" : "This system has no roles yet"}</option>
                {approving.roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name}{approving.current_roles.includes(role.name) ? " (already has it)" : ""}
                  </option>
                ))}
              </select>
            </label>
          </form>
        )}
      </Modal>
      <Modal
        open={!!created}
        title="Account created"
        onClose={() => setCreated(null)}
        footer={<button className="btn primary" onClick={() => setCreated(null)}>Done</button>}
      >
        {created && (
          <div className="stack">
            <p className="muted small"><strong>{created.name}</strong> has no email, so nothing was sent.</p>
            <SignInDetails username={created.username} employeeNo={created.employeeNo} password={created.password} />
          </div>
        )}
      </Modal>
      <Modal
        open={!!declining}
        title="Decline this request?"
        onClose={() => setDeclining(null)}
        footer={
          <>
            <button className="btn" onClick={() => setDeclining(null)}>Cancel</button>
            <button className="btn danger" form="decline-request" disabled={saving}>{saving ? "Declining…" : "Decline"}</button>
          </>
        }
      >
        {declining && (
          <form id="decline-request" className="form-grid" onSubmit={handleDecline}>
            <p className="span-2 muted small">
              <strong>{who(declining)}</strong> won't get access to {declining.application_name}. They're emailed that the request was declined (if they have an email).
            </p>
            <label className="span-2">
              Reason (optional)
              <textarea className="prose" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} rows={3} autoFocus />
              <span className="hint">If you write one, it's included in the email.</span>
            </label>
          </form>
        )}
      </Modal>
    </>
  );
}