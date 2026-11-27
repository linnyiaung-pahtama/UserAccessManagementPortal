import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage, parseDate, type MyApplication } from "../api";
import { useAuth } from "../auth";
import { useFeedback } from "../components/feedback";
import Icon from "../components/Icon";
import { Alert, Avatar, Badge, EmptyState, HeroCard, PasswordInput, PasswordStrength, SystemIcon, TimeAgo } from "../components/ui";

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export default function ProfilePage() {
  const { user, changePassword } = useAuth();
  const { toast } = useFeedback();
  const [apps, setApps] = useState<MyApplication[] | null>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get<MyApplication[]>("/api/me/applications").then(setApps).catch(() => setApps([]));
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (next !== confirm) return setError("The new passwords don't match.");
    setSaving(true);
    try {
      await changePassword(current, next);
      toast("Password updated. It now works for every system.");
      setCurrent("");
      setNext("");
      setConfirm("");
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (!user) return null;
  const name = user.full_name || user.username;
  const roleCount = apps?.reduce((n, a) => n + a.roles.length, 0) ?? 0;

  return (
    <>
      <HeroCard
        avatar={<Avatar name={name} size={84} />}
        title={name}
        badges={<>
          <Badge tone="green" dot>Active</Badge>
          {user.is_admin && <Badge tone="blue">Portal administrator</Badge>}
        </>}
        meta={<>
          <span><Icon name="user" size={14} /> {user.username}</span>
          {user.email && <span><Icon name="mail" size={14} /> {user.email}</span>}
          {user.employee_no && <span><Icon name="briefcase" size={14} /> {user.employee_no}</span>}
          <span><Icon name="clock" size={14} /> Signed in <TimeAgo value={user.last_login_at} /></span>
        </>}
        actions={<Link to="/" className="btn"><Icon name="grid" /> My applications</Link>}
        stats={[
          { label: "Applications", value: apps?.length ?? "–" },
          { label: "Roles held", value: apps ? roleCount : "–" },
          { label: "Member since", value: parseDate(user.created_at).toLocaleDateString(undefined, { month: "short", year: "numeric" }) },
          { label: "Account type", value: user.is_admin ? "Administrator" : "Member" },
        ]}
      />

      <div className="detail-grid">
        <div className="card">
          <div className="card-header">
            <div>
              <h2>My access</h2>
              <p className="muted small">Roles you hold in each application. Ask your administrator to change them.</p>
            </div>
            <Link to="/request-access" className="btn soft small"><Icon name="plus" /> Request more</Link>
          </div>
          {apps && apps.length === 0 && <EmptyState icon="lock" title="No application access yet" />}
          <div className="access-cards stagger">
            {apps?.map((a) => (
              <div key={a.id} className="access-card">
                <SystemIcon name={a.name} size={18} />
                <div className="grow">
                  <div className="access-card-title">
                    <strong>{a.name}</strong>
                    <span className="chips">{a.roles.map((r) => <Badge key={r} tone="blue">{cap(r)}</Badge>)}</span>
                  </div>
                  {a.permissions.length > 0 && (
                    <div className="perm-chips">
                      {a.permissions.map((p) => <code key={p}>{p}</code>)}
                    </div>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        <form className="card" onSubmit={handleSubmit}>
          <div className="card-header">
            <div>
              <h2>Change password</h2>
              <p className="muted small">One password for every application you use.</p>
            </div>
            <span className="icon-badge"><Icon name="key" size={18} /></span>
          </div>
          <Alert>{error}</Alert>
          <label>
            Current password
            <PasswordInput value={current} onChange={setCurrent} autoComplete="current-password" required />
          </label>
          <label>
            New password
            <PasswordInput value={next} onChange={setNext} minLength={8} maxLength={72} required />
          </label>
          <label>
            Confirm new password
            <PasswordInput value={confirm} onChange={setConfirm} required />
          </label>
          <PasswordStrength value={next} confirm={confirm} current={current} />
          <button className="btn primary block" disabled={saving}>
            {saving ? <><span className="spinner light" /> Updating…</> : <><Icon name="lock" /> Update password</>}
          </button>
        </form>
      </div>
    </>
  );
}
