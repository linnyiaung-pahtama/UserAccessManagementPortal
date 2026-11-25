import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, EMAIL_DOMAIN, errorMessage, type RequestableSystem } from "../api";
import Icon from "../components/Icon";
import { Alert } from "../components/ui";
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
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const systemName = systems?.find((s) => String(s.id) === systemId)?.name;

  return (
    <div className="auth-page">
      <aside className="auth-hero">
        <div className="brand light">
          <span className="brand-logo"><Icon name="shield" size={16} /></span>
          Access Portal
        </div>
        <div>
          <h2>Ask for access to a company system.</h2>
          <ul className="hero-points">
            <li><Icon name="check" /> Tell us your Employee No. or company email, and the system</li>
            <li><Icon name="check" /> An administrator reviews your request</li>
            <li><Icon name="check" /> They'll contact you with your sign-in details</li>
          </ul>
        </div>
        <div className="hero-foot">Need help? Contact your IT administrator.</div>
      </aside>

      <main className="auth-main">
        {sent ? (
          <div className="auth-form">
            <h1>Request sent</h1>
            <p className="muted">
              Your request for {systemName ?? "access"} has been sent to the administrators. They'll review it and
              contact you.
            </p>
            <Link className="btn block large" to={backToLogin}>Back to sign in</Link>
          </div>
        ) : (
          <form className="auth-form" onSubmit={handleSubmit}>
            <h1>Request access</h1>
            <p className="muted">An administrator will review your request.</p>
            <Alert>{error}</Alert>
            {systems?.length === 0 && (
              <Alert kind="info">No system takes access requests here at the moment. Please contact your IT administrator.</Alert>
            )}
            <label>
              Employee No. or company email
              <input
                value={who}
                onChange={(e) => setWho(e.target.value)}
                placeholder={`8-digit Employee No. or name@${EMAIL_DOMAIN}`}
                autoFocus
                autoComplete="username"
                required
              />
            </label>
            <label>
              System
              <select value={systemId} onChange={(e) => setSystemId(e.target.value)} required disabled={!systems}>
                <option value="" disabled>{systems ? "Choose a system" : "Loading…"}</option>
                {systems?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <button className="btn primary block large" disabled={busy || !systems?.length}>
              {busy ? <><span className="spinner light" /> Sending…</> : "Send request"}
            </button>
            <p className="auth-alt">
              Already have an account? <Link to={backToLogin}>Sign in</Link>
            </p>
          </form>
        )}
      </main>
    </div>
  );
}
