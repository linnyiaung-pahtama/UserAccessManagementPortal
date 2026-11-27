import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { formatDate, timeAgo } from "../api";
import { routeTiming } from "../routeTiming";
import Icon, { type IconName } from "./Icon";

export function Alert({ kind = "error", children }: { kind?: "error" | "success" | "info"; children: ReactNode }) {
  if (!children) return null;
  return (
    <div className={`alert ${kind}`} role={kind === "error" ? "alert" : "status"}>
      <Icon name={kind === "error" ? "alert" : kind === "success" ? "check" : "sparkles"} />
      <div>{children}</div>
    </div>
  );
}

export function Badge({ tone = "neutral", children, title, dot }: { tone?: "neutral" | "green" | "red" | "blue" | "amber"; children: ReactNode; title?: string; dot?: boolean }) {
  return <span className={`badge ${tone}${dot ? " with-dot" : ""}`} title={title}>{children}</span>;
}

export function StatusBadge({ active }: { active: boolean }) {
  return active ? <Badge tone="green" dot>Active</Badge> : <Badge tone="red" dot>Disabled</Badge>;
}

export function PageHeader({ title, subtitle, actions, back }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  return (
    <div className="page-header">
      <div className="page-header-text">
        {back && <div className="back">{back}</div>}
        <h1>{title}</h1>
        {subtitle && <p className="muted">{subtitle}</p>}
      </div>
      {actions && <div className="actions">{actions}</div>}
    </div>
  );
}

const AVATAR_TONES = 8;

function hash(s: string): number {
  let h = 0;
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

export function initials(name: string): string {
  const words = name.trim().split(/[\s._-]+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[words.length - 1][0]).toUpperCase();
}

export function Avatar({ name, size = 32, square = false }: { name: string; size?: number; square?: boolean }) {
  // Square avatars are systems: show the system's icon tile instead of initials.
  if (square) {
    return (
      <span className="app-icon" style={{ width: size, height: size, borderRadius: Math.round(size * 0.28) }} aria-hidden="true">
        <Icon name={systemIcon(name)} size={Math.max(12, Math.round(size * 0.48))} />
      </span>
    );
  }
  return (
    <span
      className={`avatar tone-${hash(name) % AVATAR_TONES}${square ? " square" : ""}`}
      style={{ width: size, height: size, fontSize: size * 0.38 }}
      aria-hidden="true"
    >
      {initials(name)}
    </span>
  );
}

export function TimeAgo({ value }: { value: string | null }) {
  return <time title={formatDate(value)}>{timeAgo(value)}</time>;
}

export function EmptyState({ icon = "inbox", title, children }: { icon?: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-icon"><Icon name={icon} size={22} /></div>
      <div className="empty-title">{title}</div>
      {children && <div className="muted">{children}</div>}
    </div>
  );
}

export function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(t);
  }, [copied]);
  return (
    <button
      type="button"
      className="btn small ghost icon-btn"
      title={label}
      aria-label={label}
      onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(true))}
    >
      <Icon name={copied ? "check" : "copy"} size={14} />
    </button>
  );
}

export function CopyField({ value }: { value: string }) {
  return (
    <div className="copy-field">
      <code>{value}</code>
      <CopyButton value={value} />
    </div>
  );
}

export function SecretReveal({ label, value }: { label: string; value: string }) {
  return (
    <div className="secret">
      <div className="secret-label"><Icon name="key" /> {label}</div>
      <CopyField value={value} />
      <p className="muted small">Store this in the system's configuration now. For security it won't be shown again.</p>
    </div>
  );
}

export function PasswordInput({
  value, onChange, onGenerate, autoComplete = "new-password", required, minLength, maxLength, autoFocus,
}: {
  value: string;
  onChange: (v: string) => void;
  onGenerate?: () => void;
  autoComplete?: string;
  required?: boolean;
  minLength?: number;
  maxLength?: number;
  autoFocus?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="input-group">
      <input
        type={visible ? "text" : "password"}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        required={required}
        minLength={minLength}
        maxLength={maxLength}
        autoFocus={autoFocus}
      />
      {onGenerate && (
        <button type="button" className="input-addon" title="Generate a strong password" onClick={() => { onGenerate(); setVisible(true); }}>
          <Icon name="sparkles" size={15} />
        </button>
      )}
      <button type="button" className="input-addon" title={visible ? "Hide password" : "Show password"} aria-label={visible ? "Hide password" : "Show password"} onClick={() => setVisible((v) => !v)}>
        <Icon name={visible ? "eyeOff" : "eye"} size={15} />
      </button>
    </div>
  );
}

export function Modal({
  open, title, onClose, children, footer, width = 520,
}: {
  open: boolean;
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [open, onClose]);
  if (!open) return null;
  // Rendered at the end of <body>, so it covers the sidebar and top bar too (the page area is its own layer).
  return createPortal(
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: width }} role="dialog" aria-modal="true" ref={ref}>
        <div className="modal-header">
          <h2>{title}</h2>
          <button className="btn ghost icon-btn" onClick={onClose} aria-label="Close"><Icon name="x" /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (id: T) => void }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={t.id === value} className={t.id === value ? "active" : ""} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Spinner() {
  return (
    <div className="loading" aria-label="Loading">
      <div className="skeleton" style={{ width: "38%" }} />
      <div className="skeleton" style={{ width: "92%" }} />
      <div className="skeleton" style={{ width: "76%" }} />
      <div className="skeleton" style={{ width: "84%" }} />
    </div>
  );
}

/** Counts up from 0 to `value` with an ease-out curve. */
export function CountUp({ value, duration = 900 }: { value: number; duration?: number }) {
  const [shown, setShown] = useState(0);
  useEffect(() => {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { setShown(value); return; }
    let raf = 0;
    // Start counting when the page loader lifts, so the count is seen.
    const start = Math.max(performance.now(), routeTiming.revealAt);
    const tick = (t: number) => {
      const p = Math.max(0, Math.min(1, (t - start) / duration));
      setShown(Math.round(value * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, duration]);
  return <>{shown}</>;
}

/** Picks a fitting icon for a system from its name. */
export function systemIcon(name: string): IconName {
  const n = name.toLowerCase();
  if (/plan|forecast|demand/.test(n)) return "trending";
  if (/\bbi\b|report|analytic|dashboard/.test(n)) return "barChart";
  if (/warehouse|stock|inventory/.test(n)) return "box";
  if (/deliver|logistic|fleet|transport/.test(n)) return "truck";
  if (/sales|crm|customer/.test(n)) return "users";
  if (/\bhr\b|people|leave|payroll/.test(n)) return "briefcase";
  if (/promotion|approval|form/.test(n)) return "fileText";
  if (/price|calc/.test(n)) return "dashboard";
  return "layers";
}

/** A system's icon tile (used on the launchpad and admin lists). */
export function SystemIcon({ name, size = 22 }: { name: string; size?: number }) {
  return <span className="app-icon"><Icon name={systemIcon(name)} size={size} /></span>;
}

/** Page header card with an animated gradient banner, an avatar overlapping it, and an optional stats strip. */
export function HeroCard({
  avatar, title, badges, meta, actions, stats, square = false,
}: {
  avatar: ReactNode;
  title: ReactNode;
  badges?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  stats?: { label: string; value: ReactNode }[];
  square?: boolean;
}) {
  return (
    <div className="card flush hero-card">
      <div className="hero-banner" aria-hidden="true"><span /><span /><span /></div>
      <div className="hero-body">
        <div className={`hero-avatar${square ? " square" : ""}`}>{avatar}</div>
        <div className="hero-text">
          <h1>{title}{badges && <span className="hero-badges">{badges}</span>}</h1>
          {meta && <div className="hero-meta">{meta}</div>}
        </div>
        {actions && <div className="actions hero-actions">{actions}</div>}
      </div>
      {stats && (
        <div className="hero-stats">
          {stats.map((s) => (
            <div key={s.label} className="hero-stat"><strong>{s.value}</strong><span>{s.label}</span></div>
          ))}
        </div>
      )}
    </div>
  );
}

const STRENGTH = ["Too short", "Weak", "Fair", "Good", "Strong"];

/** Live strength meter and checklist under a new-password field. */
export function PasswordStrength({ value, confirm, current }: { value: string; confirm?: string; current?: string }) {
  let score = 0;
  if (value.length >= 8) {
    score = 1;
    if (value.length >= 12) score++;
    if (/[a-z]/.test(value) && /[A-Z]/.test(value)) score++;
    if (/\d/.test(value) && /[^A-Za-z0-9]/.test(value)) score++;
  }
  const checks = [
    { label: "At least 8 characters", ok: value.length >= 8 },
    { label: "Upper and lower case letters", ok: /[a-z]/.test(value) && /[A-Z]/.test(value) },
    { label: "A number and a symbol", ok: /\d/.test(value) && /[^A-Za-z0-9]/.test(value) },
    ...(current !== undefined ? [{ label: "Different from the current one", ok: !!value && value !== current }] : []),
    ...(confirm !== undefined ? [{ label: "Both passwords match", ok: !!value && value === confirm }] : []),
  ];
  return (
    <div className={`strength s${value ? score : 0}`} aria-live="polite">
      <div className="strength-bar">{[1, 2, 3, 4].map((i) => <span key={i} className={score >= i ? "on" : ""} />)}</div>
      <div className="strength-label">{value ? STRENGTH[score] : "Choose a password"}</div>
      <ul className="strength-checks">
        {checks.map((c) => (
          <li key={c.label} className={c.ok ? "ok" : ""}><Icon name={c.ok ? "check" : "x"} size={12} /> {c.label}</li>
        ))}
      </ul>
    </div>
  );
}

/** Animated circle + tick drawn on success. */
export function SuccessCheck({ size = 76 }: { size?: number }) {
  return (
    <svg className="success-check" width={size} height={size} viewBox="0 0 52 52" aria-hidden="true">
      <circle cx="26" cy="26" r="24" />
      <path d="M15 27l7 7 15-16" />
    </svg>
  );
}
