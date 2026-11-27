import { Link } from "react-router-dom";
import Icon, { type IconName } from "./Icon";
import { CountUp } from "./ui";

export type StatTone = "blue" | "green" | "amber" | "red";

/** KPI card: icon, label, a number that counts up, and a sub-line. Tilts toward the cursor. */
export function Stat({ icon, label, value, sub, tone = "blue", to }: { icon: IconName; label: string; value: number; sub?: string; tone?: StatTone; to?: string }) {
  const body = (
    <>
      <div className="stat-icon"><Icon name={icon} size={20} /></div>
      <div>
        <div className="label-top">{label}</div>
        <div className="stat-value"><CountUp value={value} /></div>
        {sub && <div className="muted small">{sub}</div>}
      </div>
    </>
  );
  return to
    ? <Link to={to} className={`card stat clickable tilt tone-${tone}`}>{body}</Link>
    : <div className={`card stat tilt tone-${tone}`}>{body}</div>;
}
