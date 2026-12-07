import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, errorMessage } from "../api";
import AuthShell from "../components/AuthShell";
import Icon from "../components/Icon";
import { Alert, PasswordInput, PasswordStrength } from "../components/ui";

/** Opened from the "forgot password" email: choose a new password with the link's one-time token. */
export default function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get("token") ?? "";
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    if (password !== confirm) return setError("The new passwords don't match.");
    setBusy(true);
    try {
      await api.post("/api/auth/reset-password", { token, new_password: password });
      setDone(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Company Access Portal" subtitle="Choose a new password">
      <form className={`auth-card${error ? " shake" : ""}`} key={error ? `e-${error}` : "card"} onSubmit={handleSubmit}>
        <h2>Reset password</h2>
        {done ? (
          <>
            <Alert kind="success">Your password was changed. Sign in with it now; it works for every system.</Alert>
            <Link className="btn primary block large" to="/login">Sign in <Icon name="arrowRight" /></Link>
          </>
        ) : !token ? (
          <>
            <Alert>This reset link is incomplete. Open the link from the email again, or ask for a new one.</Alert>
            <p className="auth-request"><Link to="/forgot-password">Ask for a new link</Link></p>
          </>
        ) : (
          <>
            <p>Choose a new password. You'll be signed out everywhere you're signed in.</p>
            <Alert>{error}</Alert>
            <label>
              New password
              <PasswordInput value={password} onChange={setPassword} autoComplete="new-password" minLength={8} maxLength={72} autoFocus required />
            </label>
            <label>
              Confirm new password
              <PasswordInput value={confirm} onChange={setConfirm} autoComplete="new-password" required />
            </label>
            <PasswordStrength value={password} confirm={confirm} />
            <button className="btn primary block large" disabled={busy}>
              {busy ? <><span className="spinner light" /> Saving…</> : <>Save password <Icon name="arrowRight" /></>}
            </button>
            <p className="auth-request"><Link to="/forgot-password">Ask for a new link</Link></p>
          </>
        )}
      </form>
    </AuthShell>
  );
}
