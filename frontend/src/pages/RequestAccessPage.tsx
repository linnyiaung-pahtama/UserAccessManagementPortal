import { Fragment, useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, EMAIL_DOMAIN, errorMessage, type RequestableSystem } from "../api";
import AuthShell from "../components/AuthShell";
import Icon from "../components/Icon";
import { Alert, SuccessCheck, SystemIcon } from "../components/ui";
import { burst } from "../fx";
import { safeNext } from "./LoginPage";

/** The client_id of the system that sent the person to sign in (next=/oauth/authorize?client_id=...), if any. */
function clientIdFrom(next: string | null): string | null {
  if (!next?.startsWith("/oauth/")) return null;
  return new URLSearchParams(next.split("?")[1] ?? "").get("client_id");
}

export default function RequestAccessPage() {
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  const backToLogin = next ? `/login?next=${encodeURIComponent(next)}` : "/login";

  const [systems, setSystems] = useState<RequestableSystem[] | null>(null);
  const [who, setWho] = useState(""); // Employee No. (8 digits) or company email
  const [systemId, setSystemId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  useEffect(() => {
    api
      .get<RequestableSystem[]>("/api/access-requests/systems")
      .then((list) => {
        setSystems(list);
        // The system that sent them here, or the only one open for requests.
        const from = list.find((s) => s.client_id === clientIdFrom(next)) ?? (list.length === 1 ? list[0] : undefined);
        if (from) setSystemId(String(from.id));
      })
      .catch((e) => setError(errorMessage(e)));
  }, []);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      const id = who.trim();
      if (/^\d+$/.test(id) && id.length !== 8) {
        setError("Employee No. is 8 digits, e.g. 00070001.");
        return;
      }
      const person = /^\d{8}$/.test(id) ? { employee_no: id } : { email: id.toLowerCase() };
      await api.post("/api/access-requests", { ...person, application_id: Number(systemId) });
      const btn = (e.target as HTMLFormElement).querySelector("button.primary")?.getBoundingClientRect();
      if (btn) burst(btn.left + btn.width / 2, btn.top + btn.height / 2);
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const systemName = systems?.find((s) => String(s.id) === systemId)?.name;

  return (
    <AuthShell
      title={sent ? "Request sent" : "Request access"}
      subtitle={sent ? "An administrator will review it shortly" : "Pick an application and an administrator will review your request"}
      after={
        <div className="flow-steps" aria-hidden="true">
          {["Choose application", "Admin reviews", "You're contacted"].map((label, i) => {
            const at = sent ? 1 : 0;
            return (
              <Fragment key={label}>
                {i > 0 && <Icon name="arrowRight" className={`flow-arrow${at >= i ? " lit" : ""}`} />}
                <span className={`flow-step${at === i ? " on" : at > i ? " done" : ""}`}>
                  <span className="num">{at > i ? <Icon name="check" size={12} /> : i + 1}</span>
                  {label}
                </span>
              </Fragment>
            );
          })}
        </div>
      }
    >
      {sent ? (
        <div className="auth-card center">
          <SuccessCheck />
          <h2 style={{ marginTop: 14 }}>You're on the list</h2>
          <p>
            Your request for <strong>{systemName ?? "access"}</strong> has been sent to the administrators. They'll review it and
            contact you.
          </p>
          <Link className="btn primary block large" to={backToLogin}><Icon name="arrowLeft" /> Back to sign in</Link>
        </div>
      ) : (
        <form className="auth-card wide" onSubmit={handleSubmit}>
          <h2>Request access</h2>
          <p>Tell us who you are and which application you need.</p>
          <Alert>{error}</Alert>
          {systems?.length === 0 && (
            <Alert kind="info">No application takes access requests here at the moment. Please contact your IT administrator.</Alert>
          )}
          <label>
            Employee No. or company email
            <div className="field-icon">
              <Icon name="user" size={16} />
              <input
                value={who}
                onChange={(e) => setWho(e.target.value)}
                placeholder={`8-digit Employee No. or name@${EMAIL_DOMAIN}`}
                autoFocus
                autoComplete="username"
                required
              />
            </div>
          </label>
          <div className="label">Application</div>
          {!systems && <div className="skeleton" style={{ height: 64, marginBottom: 16 }} />}
          {systems && systems.length > 0 && (
            <div className="system-choice" role="radiogroup" aria-label="Application">
              {systems.map((s) => (
                <label key={s.id} className={`system-option${String(s.id) === systemId ? " on" : ""}`}>
                  <input type="radio" name="system" value={s.id} checked={String(s.id) === systemId} onChange={() => setSystemId(String(s.id))} required />
                  <SystemIcon name={s.name} size={18} />
                  <span>{s.name}</span>
                  <span className="tick"><Icon name="check" size={12} /></span>
                </label>
              ))}
            </div>
          )}
          <button className="btn primary block large" disabled={busy || !systems?.length || !systemId}>
            {busy ? <><span className="spinner light" /> Sending…</> : <>Send request <Icon name="arrowRight" /></>}
          </button>
          <p className="auth-alt">
            Already have an account? <Link to={backToLogin}>Sign in</Link>
          </p>
        </form>
      )}
    </AuthShell>
  );
}
