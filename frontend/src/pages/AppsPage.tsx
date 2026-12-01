import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, errorMessage, type MyApplication } from "../api";
import { useAuth } from "../auth";
import Icon from "../components/Icon";
import { Alert, Badge, EmptyState, Spinner, SystemIcon } from "../components/ui";

function greeting() {
  const h = new Date().getHours();
  return h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// Loaded by the sign-in page while it still shows "Verifying…", so My Applications opens already filled in, with no
// loading placeholder. Used once, by the next visit to this page.
let preloaded: MyApplication[] | null = null;

/** Load the signed-in person's applications ahead of opening this page. Never fails: on an error the page loads them. */
export async function preloadMyApplications(): Promise<void> {
  preloaded = await api.get<MyApplication[]>("/api/me/applications").catch(() => null);
}

export default function AppsPage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const [apps, setApps] = useState<MyApplication[] | null>(preloaded);
  const [error, setError] = useState("");
  const q = params.get("q") ?? "";

  useEffect(() => {
    if (preloaded) {
      preloaded = null; // shown from the sign-in page's preload; later visits load fresh
      return;
    }
    api.get<MyApplication[]>("/api/me/applications").then(setApps).catch((e) => setError(errorMessage(e)));
  }, []);

  // The whole name: Myanmar names have no separate first name.
  const firstName = user?.full_name || user?.username || "";
  const shown = apps?.filter((a) => `${a.name} ${a.description} ${a.roles.join(" ")}`.toLowerCase().includes(q.toLowerCase())) ?? [];

  return (
    <>
      <div className="welcome-row">
        <div>
          <span className="eyebrow"><Icon name="sparkles" size={12} /> {greeting()}</span>
          <h1>My Applications</h1>
          <p>Welcome, {firstName} · Choose an application to continue. You're already signed in to all of them.</p>
        </div>
        {apps && (
          <span className="pill-link">
            <Icon name="shieldCheck" size={15} /> Authorized apps: <strong>{apps.length}</strong>
          </span>
        )}
      </div>
      <Alert>{error}</Alert>
      {!apps && !error && <div className="card"><Spinner /></div>}

      {q && (
        <div className="row" style={{ marginBottom: 16 }}>
          <Badge tone="blue">Filtered by “{q}”</Badge>
          <button className="link-button small" onClick={() => setParams({})}>Clear</button>
        </div>
      )}

      {apps && apps.length === 0 && (
        <div className="card">
          <EmptyState icon="lock" title="No applications yet">
            You don't have access to any applications. <Link to="/request-access">Request access</Link> or ask your administrator to assign you a role.
          </EmptyState>
        </div>
      )}

      {apps && (
        <div className="app-grid stagger">
          {shown.map((app) => {
            const body = (
              <>
                <div className="app-card-head">
                  <SystemIcon name={app.name} />
                  <div className="grow">
                    <h3>{app.name}</h3>
                    <div className="chips" style={{ marginTop: 6 }}>
                      {app.roles.map((r) => <Badge key={r} tone="blue">{cap(r)}</Badge>)}
                    </div>
                  </div>
                </div>
                <p className="muted">{app.description || "No description"}</p>
                {app.home_url
                  ? <span className="app-open">Open app <Icon name="arrowRight" /></span>
                  : <span className="app-open disabled" title="The administrator hasn't set a launch URL for this system yet">Launch URL not configured</span>}
              </>
            );
            return app.home_url ? (
              <a key={app.id} className="card app-card clickable tilt" href={app.home_url}>{body}</a>
            ) : (
              <div key={app.id} className="card app-card clickable tilt">{body}</div>
            );
          })}
          {apps.length > 0 && (
            <Link to="/request-access" className="card app-card clickable tilt request">
              <div className="app-card-head">
                <span className="app-icon"><Icon name="plus" size={22} /></span>
                <div className="grow">
                  <h3>Need another application?</h3>
                  <p className="muted" style={{ marginTop: 4 }}>Ask an administrator for access. You'll be emailed when it's decided.</p>
                </div>
              </div>
              <span className="btn soft small" style={{ alignSelf: "stretch" }}>Request Access</span>
            </Link>
          )}
        </div>
      )}

      {apps && apps.length > 0 && shown.length === 0 && (
        <div className="card" style={{ marginTop: 18 }}><EmptyState icon="search" title="No matching applications">Try a different search.</EmptyState></div>
      )}

      {apps && apps.length > 0 && (
        <div className="note-bar">Direct app links return you to the requested app after sign-in.</div>
      )}
    </>
  );
}
