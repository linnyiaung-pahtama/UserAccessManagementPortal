import { useEffect, useState, type FormEvent } from "react";
import { Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import AuthShell from "../components/AuthShell";
import Icon from "../components/Icon";
import { Alert, PasswordInput, PasswordStrength } from "../components/ui";
import { afterSignIn } from "../routeTiming";
import { safeNext } from "./LoginPage";

/**
 * First sign-in with a password an admin set (new account or reset). The user must choose their own
 * before going anywhere: the portal guards its pages with RequireAuth, and /oauth/authorize sends
 * systems' sign-ins here too, with `next` pointing back to it so the sign-in finishes afterwards.
 */
export default function ChangePasswordPage() {
  const { user, loading, logout, changePassword } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(params.get("next"));

  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const done = !loading && !!user && !user.must_change_password;
  const toSystem = next?.startsWith("/oauth/") ?? false;

  useEffect(() => {
    // A system's sign-in continues on the backend, so it needs a full page load.
    if (done && toSystem && next) window.location.replace(next);
  }, [done, toSystem, next]);

  if (loading) return null; // the session check takes a moment as the page starts; no loading screen meanwhile
  if (!user) return <Navigate to={`/login${next ? `?next=${encodeURIComponent(next)}` : ""}`} replace />;
  // Nothing to change (or just changed): carry on to where they were going. On the way to a system, the form stays
  // with "Continuing…" on its button until the browser leaves (no loading screen).
  if (done && !toSystem) {
    afterSignIn.instantPage = true;
    return <Navigate to={next || "/"} replace />;
  }
  const continuing = done && toSystem;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (password !== confirm) return setError("The new passwords don't match.");
    setBusy(true);
    try {
      await changePassword(current, password); // clears the flag, so the next render carries on
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  async function signOut() {
    await logout();
    navigate("/login", { replace: true });
  }

  return (
    <AuthShell title="Make it yours" subtitle="Your administrator set a temporary password. Choose your own once, and it works for every system.">
      <form className={`auth-card${error ? " shake" : ""}`} key={error || "card"} onSubmit={handleSubmit}>
        <h2>Choose your password</h2>
        <p>Hi {user.full_name || user.username}. You signed in with a temporary password. Choose your own to continue.</p>
        <Alert>{error}</Alert>
        <label>
          Temporary password
          <PasswordInput value={current} onChange={setCurrent} autoComplete="current-password" autoFocus required />
        </label>
        <label>
          New password
          <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" minLength={8} maxLength={72} required />
        </label>
        <label>
          Confirm new password
          <PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" required />
        </label>
        <PasswordStrength value={password} confirm={confirm} current={current} />
        <button className="btn primary block large" disabled={busy || continuing}>
          {continuing ? <><span className="spinner light" /> Continuing…</>
            : busy ? <><span className="spinner light" /> Saving…</>
            : <>Save and continue <Icon name="arrowRight" /></>}
        </button>
        <button type="button" className="btn ghost block" onClick={signOut} style={{ marginTop: 8 }}>
          <Icon name="logout" /> Sign out
        </button>
      </form>
    </AuthShell>
  );
}
