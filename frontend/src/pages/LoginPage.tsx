import { Fragment, useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { errorMessage } from "../api";
import { useAuth } from "../auth";
import AuthShell from "../components/AuthShell";
import Icon from "../components/Icon";
import { Alert, PasswordInput } from "../components/ui";
import { usePublicAppNames } from "../publicApps";
import { afterSignIn } from "../routeTiming";
import { preloadMyApplications } from "./AppsPage";

const LAST_WORD = "every authorized app";

/** Cycles through the real application names, ending on "every authorized app". */
function RotatingWord() {
  const names = usePublicAppNames();
  const words = [...(names ?? []), LAST_WORD];
  const [i, setI] = useState(0);
  useEffect(() => {
    if (words.length < 2) return;
    const t = setInterval(() => setI((n) => n + 1), 2200);
    return () => clearInterval(t);
  }, [words.length]);
  const word = words[i % words.length];
  return <span className="rotator"><span key={word}>{word}</span></span>;
}

/** Only same-origin relative paths are accepted, to prevent open redirects. */
export function safeNext(next: string | null): string | null {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return null;
  return next;
}

const STEPS = ["Sign in", "Verify identity", "Open authorized app"];

export default function LoginPage() {
  const { user, loading, login } = useAuth();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const next = safeNext(params.get("next"));
  const fromSystem = next?.startsWith("/oauth/") ?? false;

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [step, setStep] = useState(0); // 0 sign in, 1 verifying, 2 opening

  async function proceed(justSignedIn: boolean) {
    // OIDC requests continue on the backend, so they need a full page load.
    if (fromSystem && next) {
      window.location.assign(next);
      return;
    }
    const to = next || "/";
    if (justSignedIn) {
      // No loading screen after signing in: My Applications is loaded while "Verifying…" still shows, and the
      // first page appears at once (see afterSignIn in routeTiming.ts).
      if (to === "/" && !user?.must_change_password) await preloadMyApplications();
      afterSignIn.instantPage = true;
    }
    navigate(to, { replace: true });
  }

  // Signed in (or already signed in): go straight on, with no success animation or pause.
  useEffect(() => {
    if (loading || !user) return;
    setStep(2);
    void proceed(busy);
  }, [loading, user]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setBusy(true);
    setStep(1);
    try {
      await login(username, password);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
      setStep(0);
    }
  }

  return (
    <AuthShell
      title="Company Access Portal"
      subtitle={<>Sign in once, then open <RotatingWord /></>}
      after={
        <div className="flow-steps" aria-hidden="true">
          {STEPS.map((label, i) => (
            <Fragment key={label}>
              {i > 0 && <Icon name="arrowRight" className={`flow-arrow${step >= i ? " lit" : ""}`} />}
              <span className={`flow-step${step === i ? " on" : step > i ? " done" : ""}`}>
                <span className="num">{step > i ? <Icon name="check" size={12} /> : i + 1}</span>
                {label}
              </span>
            </Fragment>
          ))}
        </div>
      }
    >
      <form className={`auth-card${error ? " shake" : ""}`} key={error ? `e-${error}` : "card"} onSubmit={handleSubmit}>
        <h2>Sign in</h2>
        <p>
          {fromSystem
            ? "Sign in once to continue to the system you requested."
            : "Use your company account to continue."}
        </p>
        <Alert>{error}</Alert>
        <label>
          Email or Employee No.
          <div className="field-icon">
            <Icon name="user" size={16} />
            <input value={username} onChange={(e) => setUsername(e.target.value)} autoFocus autoComplete="username" required placeholder="name@pahtama.com or 00070001" />
          </div>
        </label>
        <label>
          Password
          <PasswordInput value={password} onChange={setPassword} autoComplete="current-password" required />
        </label>
        <p className="auth-forgot">
          <Link to="/forgot-password">Forgot password?</Link>
        </p>
        <button className="btn primary block large" disabled={busy}>
          {busy ? <><span className="spinner light" /> Verifying…</> : <>Continue <Icon name="arrowRight" /></>}
        </button>

        <p className="auth-request">
          No access yet?{" "}
          <Link to={next ? `/request-access?next=${encodeURIComponent(next)}` : "/request-access"}>
            <Icon name="plusSquare" size={14} /> Request access to an application
          </Link>
        </p>

        <div className="auth-foot">
          <span><Icon name="lock" size={13} /> Single sign-on (OpenID Connect)</span>
          <span title="Contact your IT administrator">Need help? Contact IT</span>
        </div>
      </form>
    </AuthShell>
  );
}
