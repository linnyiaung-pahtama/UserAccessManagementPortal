import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage } from "../api";
import AuthShell from "../components/AuthShell";
import Icon from "../components/Icon";
import { Alert } from "../components/ui";

/** "Forgot password?": a reset link is emailed to the account's address. The answer is the same whether or not
 *  an account exists, so the page can't be used to find out who has one. */
export default function ForgotPasswordPage() {
  const [login, setLogin] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    try {
      await api.post("/api/auth/forgot-password", { login: login.trim() });
      setSent(true);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthShell title="Company Access Portal" subtitle="Reset your password">
      <form className={`auth-card${error ? " shake" : ""}`} key={error ? `e-${error}` : "card"} onSubmit={handleSubmit}>
        <h2>Forgot password</h2>
        {sent ? (
          <Alert kind="success">
            If an account matches, a reset link is on its way to the account's email. It works once, for 30 minutes.
            Check your spam folder if it doesn't arrive.
          </Alert>
        ) : (
          <>
            <p>Enter your email or Employee No. We'll email you a link to choose a new password.</p>
            <Alert>{error}</Alert>
            <label>
              Email or Employee No.
              <div className="field-icon">
                <Icon name="user" size={16} />
                <input value={login} onChange={(e) => setLogin(e.target.value)} autoFocus autoComplete="username" required placeholder="name@pahtama.com or 00070001" />
              </div>
            </label>
            <button className="btn primary block large" disabled={busy}>
              {busy ? <><span className="spinner light" /> Sending…</> : <>Send reset link <Icon name="arrowRight" /></>}
            </button>
          </>
        )}
        <p className="auth-request">
          <Link to="/login">Back to sign in</Link>
        </p>
      </form>
    </AuthShell>
  );
}
