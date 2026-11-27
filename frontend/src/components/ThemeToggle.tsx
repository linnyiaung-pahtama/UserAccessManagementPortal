import type { MouseEvent } from "react";
import { useTheme, type ThemeMode } from "../theme";
import Icon, { type IconName } from "./Icon";

const at = (e: MouseEvent) => ({ x: e.clientX, y: e.clientY });

/** Round sun/moon button: the new theme grows out of the click point. */
export function ThemeToggle({ className = "" }: { className?: string }) {
  const { resolved, toggle } = useTheme();
  const label = resolved === "dark" ? "Switch to light mode" : "Switch to dark mode";
  return (
    <button type="button" className={`icon-circle theme-toggle ${className}`} onClick={(e) => toggle(at(e))} title={label} aria-label={label}>
      <Icon name="sun" size={18} className="sun" />
      <Icon name="moon" size={18} className="moon" />
    </button>
  );
}

const MODES: { id: ThemeMode; label: string; icon: IconName }[] = [
  { id: "light", label: "Light", icon: "sun" },
  { id: "dark", label: "Dark", icon: "moon" },
  { id: "system", label: "System", icon: "monitor" },
];

/** Light / Dark / System picker (in the profile menu). */
export function ThemePicker() {
  const { mode, setMode } = useTheme();
  return (
    <div className="theme-picker" role="radiogroup" aria-label="Theme">
      {MODES.map((m) => (
        <button key={m.id} type="button" role="radio" aria-checked={mode === m.id} className={mode === m.id ? "on" : ""} onClick={(e) => setMode(m.id, at(e))}>
          <Icon name={m.icon} size={14} /> {m.label}
        </button>
      ))}
    </div>
  );
}
