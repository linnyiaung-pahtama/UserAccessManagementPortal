import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth";
import AuthShell from "../components/AuthShell";
import Icon from "../components/Icon";

export default function AccessDeniedPage() {
  const [params] = useSearchParams();
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const app = params.get("app");

  async function switchAccount() {
    await logout();
    navigate("/login", { replace: true });
  }

  return (
    <AuthShell tone="danger" title="Access denied" subtitle="Your sign-in worked, but this application needs a role you don't have">
      <div className="auth-card center">
        <div className="denied-icon"><Icon name="lock" size={28} /></div>
        <h2>You don't have access</h2>
        <p>
          Your account has no role in <strong>{app || "this application"}</strong>, so the portal can't sign you in to it.
          Ask your administrator to grant you a role, then try again.
        </p>
        <Link className="btn primary block large" to="/"><Icon name="grid" /> Go to my applications</Link>
        <Link className="btn block" to="/request-access" style={{ marginTop: 10 }}><Icon name="plusSquare" /> Request access</Link>
        {user && (
          <p className="auth-alt small">
            Signed in as <strong>{user.username}</strong> · <button className="link-button" onClick={switchAccount}>Use a different account</button>
          </p>
        )}
      </div>
    </AuthShell>
  );
}
