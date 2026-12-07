import { useEffect, useState } from "react";
import { api, errorMessage, formatDate, parseDate, type AuditEntry } from "../../api";
import Icon, { type IconName } from "../../components/Icon";
import { Alert, Avatar, EmptyState, PageHeader, Spinner, TimeAgo } from "../../components/ui";
import { Stat } from "../../components/Stat";

function dayLabel(d: Date): string {
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}

function actionIcon(action: string): IconName {
  if (action === "login") return "key";
  if (action === "logout") return "logout";
  if (action.endsWith("failed")) return "alert";
  if (action.endsWith("denied")) return "ban";
  if (action.startsWith("sso.")) return "external";
  if (action.endsWith("delete")) return "trash";
  if (action === "user.roles" || action.startsWith("role.") || action.startsWith("permission.")) return "shieldCheck";
  if (action.startsWith("user.")) return "user";
  if (action === "app.sign_in_tiles") return "monitor";
  if (action.startsWith("app.")) return "layers";
  if (action.startsWith("access.")) return "fileText";
  return "activity";
}

const LABELS: Record<string, string> = {
  login: "signed in to the portal",
  "login.failed": "failed to sign in as",
  logout: "signed out",
  "sso.authorize": "signed in to",
  "sso.denied": "was denied access to",
  "user.create": "created user",
  "user.update": "updated user",
  "user.delete": "deleted user",
  "user.roles": "changed access for",
  "user.password_changed": "changed their password",
  "password.reset_requested": "asked for a password reset link",
  "password.reset_request_unknown": "password reset asked for unknown account",
  "password.reset": "reset their password with an emailed link",
  "app.create": "registered system",
  "app.update": "updated system",
  "app.delete": "deleted system",
  "app.rotate_secret": "rotated the client secret of",
  "app.sign_in_tiles": "changed the application tiles on the",
  "role.create": "added role",
  "role.update": "updated role",
  "role.delete": "deleted role",
  "role.permissions": "changed role permissions in",
  "permission.create": "added permission",
  "permission.update": "updated permission",
  "permission.delete": "deleted permission",
  "access.request": "requested access:",
  "access.approve": "approved the access request of",
  "access.decline": "declined the access request of",
};
// Actions where the target is the actor themselves.
const SELF_ACTIONS = new Set(["login", "logout", "user.password_changed"]);

export function describe(e: AuditEntry): { verb: string; target: string } {
  return { verb: LABELS[e.action] ?? e.action, target: SELF_ACTIONS.has(e.action) ? "" : e.target };
}

export function actionTone(action: string): "red" | "green" | "blue" | "neutral" {
  if (action.endsWith("failed") || action.endsWith("denied") || action.endsWith("delete")) return "red";
  if (action === "login" || action === "sso.authorize") return "green";
  if (action === "user.roles" || action.startsWith("role.") || action.startsWith("permission.")) return "blue";
  return "neutral";
}

const FILTERS = {
  all: { label: "All", match: () => true },
  signin: { label: "Sign-ins", match: (a: string) => a.startsWith("login") || a === "logout" || a.startsWith("sso.") },
  access: { label: "Access changes", match: (a: string) => a === "user.roles" || a.startsWith("role.") || a.startsWith("permission.") },
  admin: { label: "Users & systems", match: (a: string) => (a.startsWith("user.") && a !== "user.roles") || a.startsWith("app.") || a.startsWith("access.") },
  problems: { label: "Problems", match: (a: string) => a.endsWith("failed") || a.endsWith("denied") },
} as const;
type FilterId = keyof typeof FILTERS;

export default function AuditPage() {
  const [entries, setEntries] = useState<AuditEntry[] | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<FilterId>("all");
  const [error, setError] = useState("");

  useEffect(() => {
    const t = setTimeout(() => {
      api
        .get<AuditEntry[]>(`/api/admin/audit?limit=500${q ? `&q=${encodeURIComponent(q)}` : ""}`)
        .then(setEntries)
        .catch((e) => setError(errorMessage(e)));
    }, 200);
    return () => clearTimeout(t);
  }, [q]);

  const shown = entries?.filter((e) => FILTERS[filter].match(e.action)) ?? [];
  const n = (id: FilterId) => entries?.filter((e) => FILTERS[id].match(e.action)).length ?? 0;

  // Group by day, newest first ("Today", "Yesterday", then dates).
  const groups: { label: string; items: AuditEntry[] }[] = [];
  for (const e of shown) {
    const label = dayLabel(parseDate(e.created_at));
    if (groups[groups.length - 1]?.label !== label) groups.push({ label, items: [] });
    groups[groups.length - 1].items.push(e);
  }

  return (
    <>
      <PageHeader title="Sign-in & Audit Logs" subtitle="Sign-ins, SSO grants and every change to users, applications and roles." />
      <Alert>{error}</Alert>
      <div className="stats stagger">
        <Stat icon="activity" label="Events recorded" value={entries?.length ?? 0} sub="latest 500 shown" />
        <Stat icon="key" label="Sign-ins" value={n("signin")} sub="portal and SSO" tone="green" />
        <Stat icon="shieldCheck" label="Access changes" value={n("access")} sub="roles and permissions" tone="amber" />
        <Stat icon="alert" label="Problems" value={n("problems")} sub="failed or denied" tone={n("problems") ? "red" : "green"} />
      </div>
      <div className="card flush">
        <div className="toolbar">
          <div className="segmented">
            {(Object.keys(FILTERS) as FilterId[]).map((id) => (
              <button key={id} className={filter === id ? "active" : ""} onClick={() => setFilter(id)}>
                {FILTERS[id].label}
                {entries && <span className="count">{entries.filter((e) => FILTERS[id].match(e.action)).length}</span>}
              </button>
            ))}
          </div>
          <div className="search-box">
            <Icon name="search" />
            <input placeholder="Search user, system or action…" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>

        {!entries && !error && <Spinner />}
        {entries && shown.length === 0 && <EmptyState icon="activity" title="No matching events" />}
        {groups.map((g) => (
          <section key={g.label} className="feed-day">
            <div className="day-label"><span>{g.label}</span><span className="count">{g.items.length}</span></div>
            <ul className="feed">
              {g.items.map((e) => {
                const { verb, target } = describe(e);
                return (
                  <li key={e.id} className={`feed-item tone-${actionTone(e.action)}`}>
                    <span className="feed-icon"><Icon name={actionIcon(e.action)} size={16} /></span>
                    <div className="grow">
                      <div className="feed-text">
                        {e.actor_username ? <Avatar name={e.actor_username} size={20} /> : null}
                        <strong>{e.actor_username || "Someone"}</strong> <span className="muted">{verb}</span> {target && <strong>{target}</strong>}
                      </div>
                      {(e.detail || e.ip) && (
                        <div className="muted small">{e.detail}{e.detail && e.ip ? " · " : ""}{e.ip && <span className="mono">{e.ip}</span>}</div>
                      )}
                    </div>
                    <time className="feed-time" title={formatDate(e.created_at)}>
                      {parseDate(e.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                      <span><TimeAgo value={e.created_at} /></span>
                    </time>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
