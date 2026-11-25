import { useEffect, useState } from "react";
import { api, errorMessage, type Employee } from "../api";
import Icon from "./Icon";
import { Alert, Badge, CopyField } from "./ui";

/** Why an employee can't be picked for an account, or null when they can. */
function unavailable(e: Employee): string | null {
  if (!e.on_list) return "No longer on the staff list";
  if (e.user_id !== null) return `Already has an account (${e.username})`;
  return null;
}

/** Search the staff list by Employee No. or name and pick one. Employees who already have an account, or who are
 *  no longer on the list, are shown but can't be chosen. */
export function EmployeePicker({ value, onChange, autoFocus }: {
  value: Employee | null;
  onChange: (e: Employee | null) => void;
  autoFocus?: boolean;
}) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Employee[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (value) return;
    let stale = false;
    const t = setTimeout(() => {
      api
        .get<Employee[]>(`/api/admin/employees?q=${encodeURIComponent(q.trim())}`)
        .then((list) => !stale && setResults(list.slice(0, 8)))
        .catch((e) => !stale && setError(errorMessage(e)));
    }, 200);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [q, value]);

  if (value) {
    return (
      <div className="picked-employee">
        <div>
          <strong>{value.name}</strong> <span className="muted small">{value.employee_no}</span>
          <div className="muted small">{[value.department, value.position].filter(Boolean).join(" · ")}</div>
        </div>
        <button type="button" className="btn small" onClick={() => onChange(null)}>Change</button>
      </div>
    );
  }

  return (
    <div>
      <div className="search-box">
        <Icon name="search" />
        <input
          placeholder="Search by Employee No. or name…"
          value={q}
          autoFocus={autoFocus}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>
      <Alert>{error}</Alert>
      {results && results.length === 0 && <p className="muted small">Nobody on the staff list matches.</p>}
      {results && results.length > 0 && (
        <div className="employee-results">
          {results.map((e) => {
            const reason = unavailable(e);
            return (
              <button
                type="button"
                key={e.employee_no}
                className="employee-result"
                disabled={!!reason}
                onClick={() => onChange(e)}
              >
                <span>
                  <strong>{e.name}</strong> <span className="muted small">{e.employee_no}</span>
                  <span className="muted small block">{e.department || "No department"}</span>
                </span>
                {reason && <Badge tone={e.on_list ? "neutral" : "red"}>{reason}</Badge>}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

/** Shown once after an account without an email is made: there is no email to send the details to. */
export function SignInDetails({ username, employeeNo, password }: { username: string; employeeNo: string | null; password: string }) {
  return (
    <div className="secret">
      <div className="secret-label"><Icon name="key" /> Sign-in details</div>
      <div className="stack">
        <div>
          <div className="muted small">Username</div>
          <CopyField value={username} />
        </div>
        {employeeNo && (
          <div>
            <div className="muted small">Employee No. (can be used to sign in too)</div>
            <CopyField value={employeeNo} />
          </div>
        )}
        <div>
          <div className="muted small">Temporary password</div>
          <CopyField value={password} />
        </div>
      </div>
      <p className="muted small">Pass these on to the person; they won't be shown again. They choose their own password the first time they sign in.</p>
    </div>
  );
}
