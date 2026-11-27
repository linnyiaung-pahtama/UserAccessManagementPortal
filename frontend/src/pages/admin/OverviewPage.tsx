import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, errorMessage, type AuditEntry, type Overview } from "../../api";
import Icon from "../../components/Icon";
import { Stat } from "../../components/Stat";
import { Alert, Badge, EmptyState, PageHeader, Spinner, SystemIcon, TimeAgo } from "../../components/ui";
import { actionTone, describe } from "./AuditPage";

export { Stat } from "../../components/Stat";

export function IntegrationStrip() {
  return (
    <div className="integration">
      <span className="tag">Integration model</span>
      <span className="node">Organization Identity</span>
      <span className="arrow" />
      <span className="node hl">Access Portal / SSO</span>
      <span className="arrow" />
      <span className="node">Connected Applications</span>
      <span className="meta">Per-app roles and permissions · Token-based authorization · Audit trail · OIDC (authorization code + PKCE)</span>
    </div>
  );
}

export default function OverviewPage() {
  const [data, setData] = useState<Overview | null>(null);
  const [recent, setRecent] = useState<AuditEntry[]>([]);
  const [pending, setPending] = useState(0);
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([
      api.get<Overview>("/api/admin/overview"),
      api.get<AuditEntry[]>("/api/admin/audit?limit=8"),
      api.get<{ open: number }>("/api/admin/access-requests/count"),
    ])
      .then(([o, a, c]) => {
        setData(o);
        setRecent(a);
        setPending(c.open);
      })
      .catch((e) => setError(errorMessage(e)));
  }, []);

  if (error) return <Alert>{error}</Alert>;
  if (!data) return <div className="card"><Spinner /></div>;

  const maxMembers = Math.max(1, ...data.systems.map((s) => s.member_count));
  const problems = data.failed_sign_ins_24h + data.denied_24h;

  return (
    <>
      <PageHeader
        title="Access Overview"
        subtitle="Accounts, connected applications and sign-in activity across the company."
        actions={<>
          <Link to="/admin/audit" className="btn"><Icon name="clock" /> Audit logs</Link>
          <Link to="/admin/users" className="btn primary"><Icon name="users" /> Manage users</Link>
        </>}
      />

      <div className="stats stagger">
        <Stat icon="user" label="Active users" value={data.users_active} sub={`${data.users_total} total · ${data.admins} admin${data.admins === 1 ? "" : "s"}`} to="/admin/users" />
        <Stat icon="layers" label="Connected apps" value={data.systems_total} sub="signing in via SSO" tone="green" to="/admin/applications" />
        <Stat icon="clock" label="Pending requests" value={pending} sub="waiting for a decision" tone="amber" to="/admin/access-requests" />
        <Stat
          icon="ban"
          label="Failed or denied"
          value={problems}
          sub={`last 24h · ${data.failed_sign_ins_24h} bad password, ${data.denied_24h} no access`}
          tone={problems > 0 ? "red" : "green"}
          to="/admin/audit"
        />
        {data.leavers > 0 && (
          <Stat
            icon="alert"
            label="Leavers to review"
            value={data.leavers}
            sub="off the staff list, account still enabled"
            tone="red"
            to="/admin/employees"
          />
        )}
      </div>

      <div className="two-col">
        <div className="card">
          <div className="card-header">
            <div>
              <h2>Connected applications</h2>
              <p className="muted small">Users holding at least one role</p>
            </div>
            <Link to="/admin/applications" className="small">View all <Icon name="chevronRight" size={13} /></Link>
          </div>
          {data.systems.length === 0 ? (
            <EmptyState icon="layers" title="No applications yet"><Link to="/admin/applications">Register your first application</Link></EmptyState>
          ) : (
            <ul className="list">
              {data.systems.map((s) => (
                <li key={s.id}>
                  <Link to={`/admin/applications/${s.id}`} className="list-row">
                    <SystemIcon name={s.name} size={18} />
                    <div className="grow">
                      <div className="list-title">{s.name} {!s.is_active && <Badge tone="red">Disabled</Badge>}</div>
                      <div className="bar"><span style={{ width: `${(s.member_count / maxMembers) * 100}%` }} /></div>
                    </div>
                    <div className="list-metric"><strong>{s.member_count}</strong> <span className="muted small">users · {s.role_count} roles</span></div>
                    <Icon name="chevronRight" className="muted" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h2>Recent access activity</h2>
              <p className="muted small">{data.sso_grants_24h} SSO sign-ins and {data.sign_ins_24h} portal logins in the last 24h</p>
            </div>
            <Link to="/admin/audit" className="small">Audit log <Icon name="chevronRight" size={13} /></Link>
          </div>
          {recent.length === 0 ? (
            <EmptyState icon="activity" title="No activity yet" />
          ) : (
            <ul className="timeline">
              {recent.map((e) => {
                const { verb, target } = describe(e);
                return (
                  <li key={e.id}>
                    <span className={`dot ${actionTone(e.action)}`} />
                    <div className="grow">
                      <div>
                        <strong>{e.actor_username || "Someone"}</strong> <span className="muted">{verb}</span> {target}
                      </div>
                      {e.detail && <div className="muted small">{e.detail}</div>}
                    </div>
                    <span className="muted small nowrap"><TimeAgo value={e.created_at} /></span>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <IntegrationStrip />
    </>
  );
}
