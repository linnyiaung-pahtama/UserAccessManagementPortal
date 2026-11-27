import { useLayoutEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { routeTiming } from "../routeTiming";
import { PAHTAMA_WORDMARK, PahtamaMark } from "./BrandLogo";

/** The Pahtama mark assembling itself (petals spin in, lock, fly apart, again) inside spinning rings in the brand
 *  colours, the "PAHTAMA GROUP" wordmark and an indeterminate bar. */
export function LogoLoader({ label }: { label?: string }) {
  return (
    <div className="logo-loader">
      <div className="ll-mark">
        <span className="ll-glow" />
        <span className="ll-ring" />
        <span className="ll-ring r2" />
        <PahtamaMark size={54} loop />
      </div>
      <img className="ll-wordmark" src={PAHTAMA_WORDMARK} alt="Pahtama Group" draggable={false} />
      <div className="ll-bar"><span /></div>
      {label && <div className="ll-label">{label}…</div>}
    </div>
  );
}

/** Full-screen loader (first load, session check). */
export function SplashScreen({ label = "Loading" }: { label?: string }) {
  return (
    <div className="route-loader full" role="status" aria-live="polite">
      <LogoLoader label={label} />
    </div>
  );
}

const LABELS: [RegExp, string][] = [
  [/^\/admin\/users\/\d+/, "Loading user details"],
  [/^\/admin\/users/, "Loading users"],
  [/^\/admin\/applications\/\d+/, "Loading application"],
  [/^\/admin\/applications/, "Loading applications"],
  [/^\/admin\/access-requests/, "Loading access requests"],
  [/^\/admin\/audit/, "Loading audit logs"],
  [/^\/admin/, "Loading overview"],
  [/^\/profile/, "Loading your profile"],
  [/^\/login/, "Preparing secure sign-in"],
  [/^\/request-access/, "Opening access request"],
  [/^\/change-password/, "Securing your account"],
  [/^\/access-denied/, "Checking your access"],
  [/^\//, "Loading your applications"],
];

const FIRST_MS = 900; // first load: long enough for one full logo cycle
const NAV_MS = 900;   // every page change after that: the petals spin in and lock together (~0.86 s) before it lifts
const FADE_MS = 360;

interface LoaderState { phase: "show" | "hide"; variant: "full" | "blur"; label: string; id: number }

/**
 * Shows the logo loader on every page change. While it's up, the new page's entrance animations are
 * paused (html.route-loading), so they play as the loader lifts instead of finishing unseen behind it.
 */
export default function RouteLoader() {
  const { pathname } = useLocation();
  const initial = useRef(true);
  const [state, setState] = useState<LoaderState | null>(null);

  useLayoutEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const first = initial.current;
    const showMs = first ? FIRST_MS : NAV_MS;
    const label = first ? "Starting Access Portal" : LABELS.find(([re]) => re.test(pathname))?.[1] ?? "Loading";

    routeTiming.revealAt = performance.now() + showMs;
    document.documentElement.classList.add("route-loading");
    // First load: solid splash (nothing to show behind yet). Every page change after: the same splash, full screen,
    // over a frosted blur of the portal.
    setState({ phase: "show", variant: first ? "full" : "blur", label, id: performance.now() });

    const reveal = setTimeout(() => {
      initial.current = false;
      document.documentElement.classList.remove("route-loading");
      setState((s) => (s ? { ...s, phase: "hide" } : s));
    }, showMs);
    const done = setTimeout(() => setState(null), showMs + FADE_MS);
    return () => {
      clearTimeout(reveal);
      clearTimeout(done);
    };
  }, [pathname]);

  if (!state) return null;
  return (
    <>
      <div key={`bar${state.id}`} className={`route-progress ${state.phase}`} />
      <div key={state.id} className={`route-loader ${state.variant} ${state.phase}`} role="status" aria-live="polite">
        <LogoLoader label={state.label} />
      </div>
    </>
  );
}
