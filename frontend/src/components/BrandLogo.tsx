import { useEffect, useState } from "react";
import logo from "../assets/pahtama-logo.png";
import markImg from "../assets/pahtama-mark.png";
import Icon from "./Icon";

// The Pahtama Group logo, from the company's own artwork (assets/pahtama-logo.png, background made transparent;
// pahtama-mark.png is cut from it, and public/favicon.png is the mark).
//
// The full logo on the sign-in pages is still (no animation). The mark alone in the sidebar is animated: the same
// image is drawn several times, each copy cut to one petal (split along the mark's diagonals, which run through the
// gaps between them). The petals spin in and lock together; once assembled, one whole copy of the image takes over,
// so the resting mark is pixel for pixel the original. Hovering spreads the petals apart a little.

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** True once the intro has played, `ms` after it starts. `still` starts it assembled (no intro). */
function useAssembled(ms: number, still = false): boolean {
  const [assembled, setAssembled] = useState(() => still || prefersReducedMotion());
  useEffect(() => {
    if (assembled) return;
    const t = setTimeout(() => setAssembled(true), ms);
    return () => clearTimeout(t);
  }, []);
  return assembled;
}

// The mark alone is a square centred on the petals, so its diagonals split it into four triangles.
const MARK_PIECES = [
  { part: "top", clip: "polygon(0 0, 100% 0, 50% 50%)" },
  { part: "right", clip: "polygon(100% 0, 100% 100%, 50% 50%)" },
  { part: "bottom", clip: "polygon(0 100%, 100% 100%, 50% 50%)" },
  { part: "left", clip: "polygon(0 0, 0 100%, 50% 50%)" },
];

/** The company logo (mark + wordmark) for the sign-in pages, shown still. `height` (px) is the whole lockup; without
 *  it the stylesheet sizes it (it shrinks on short screens). `alert` adds a red lock badge (Access denied). */
export default function BrandLogo({ height, alert = false }: { height?: number; alert?: boolean }) {
  return (
    <div className="brand-mark" style={height ? { height } : undefined} role="img" aria-label="Pahtama Group">
      <img src={logo} alt="" draggable={false} />
      {alert && <span className="bm-alert"><Icon name="lock" size={13} /></span>}
    </div>
  );
}

/** The four petals alone (sidebar). Plays its intro once; `still` shows it whole from the start (right after
 *  signing in). Size in px. */
export function PahtamaMark({ size, still = false }: { size: number; still?: boolean }) {
  const assembled = useAssembled(1100, still);
  return (
    <span className={`pm${assembled ? " assembled" : ""}`} style={{ width: size, height: size }} aria-hidden="true">
      {MARK_PIECES.map((p) => (
        <img key={p.part} src={markImg} alt="" draggable={false} className={`pm-piece pm-${p.part}`} style={{ clipPath: p.clip }} />
      ))}
      <img src={markImg} alt="" draggable={false} className="pm-full" />
    </span>
  );
}
