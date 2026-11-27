import { useEffect, useState } from "react";
import logo from "../assets/pahtama-logo.png";
import markImg from "../assets/pahtama-mark.png";
import wordmarkImg from "../assets/pahtama-wordmark.png";
import { routeTiming } from "../routeTiming";
import Icon from "./Icon";

// The Pahtama Group logo, from the company's own artwork (assets/pahtama-logo.png, background made transparent;
// pahtama-mark.png and pahtama-wordmark.png are cut from it, and public/favicon.png is the mark).
//
// To animate it, the same image is drawn several times, each copy cut to one part: the four petals (split along the
// mark's diagonals, which run through the gaps between them) and, for the full logo, the "PAHTAMA GROUP" wordmark.
// The petals spin in and lock together; once assembled, one whole copy of the image takes over, so the resting logo
// is pixel for pixel the original. Hovering spreads the petals apart a little.

/** The wordmark alone ("PAHTAMA GROUP"), for the page loader. */
export const PAHTAMA_WORDMARK = wordmarkImg;

const prefersReducedMotion = () =>
  typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** True once the intro has played: `ms` after the page loader lifts (animations are paused while it shows). */
function useAssembled(ms: number): boolean {
  const [assembled, setAssembled] = useState(prefersReducedMotion);
  useEffect(() => {
    if (assembled) return;
    const wait = Math.max(0, routeTiming.revealAt - performance.now()) + ms;
    const t = setTimeout(() => setAssembled(true), wait);
    return () => clearTimeout(t);
  }, []);
  return assembled;
}

// Full logo, measured on the 148 x 131 px image: mark centre (72, 45), cut between mark and wordmark at y 89.
const LOGO_PIECES = [
  { part: "top", clip: "polygon(18.24% 0, 79.05% 0, 48.65% 34.35%)" },
  { part: "right", clip: "polygon(79.05% 0, 100% 0, 100% 67.94%, 78.38% 67.94%, 48.65% 34.35%)" },
  { part: "bottom", clip: "polygon(48.65% 34.35%, 78.38% 67.94%, 18.92% 67.94%)" },
  { part: "left", clip: "polygon(0 0, 18.24% 0, 48.65% 34.35%, 18.92% 67.94%, 0 67.94%)" },
  { part: "word", clip: "polygon(0 67.94%, 100% 67.94%, 100% 100%, 0 100%)" },
];
// The mark alone is a square centred on the petals, so its diagonals split it into four triangles.
const MARK_PIECES = [
  { part: "top", clip: "polygon(0 0, 100% 0, 50% 50%)" },
  { part: "right", clip: "polygon(100% 0, 100% 100%, 50% 50%)" },
  { part: "bottom", clip: "polygon(0 100%, 100% 100%, 50% 50%)" },
  { part: "left", clip: "polygon(0 0, 0 100%, 50% 50%)" },
];

/** The animated company logo (mark + wordmark) for the sign-in pages. `height` (px) is the whole lockup; without it
 *  the stylesheet sizes it (it shrinks on short screens). `alert` adds a red lock badge (Access denied). */
export default function BrandLogo({ height, alert = false }: { height?: number; alert?: boolean }) {
  const assembled = useAssembled(1500); // when the last piece has landed (see .bm-piece delays in index.css)
  return (
    <div
      className={`brand-mark${assembled ? " assembled" : ""}`}
      style={height ? { height } : undefined}
      role="img"
      aria-label="Pahtama Group"
    >
      <span className="bm-halo" />
      <span className="bm-pulse" />
      {LOGO_PIECES.map((p) => (
        <img key={p.part} src={logo} alt="" draggable={false} className={`bm-piece bm-${p.part}`} style={{ clipPath: p.clip }} />
      ))}
      <img src={logo} alt="" draggable={false} className="bm-full" />
      <span className="bm-shine" style={{ maskImage: `url(${logo})`, WebkitMaskImage: `url(${logo})` }} />
      {alert && <span className="bm-alert"><Icon name="lock" size={13} /></span>}
    </div>
  );
}

/** The four petals alone. Plays its intro once (sidebar), or with `loop` assembles and flies apart again and again
 *  (page loader). Size in px. */
export function PahtamaMark({ size, loop = false }: { size: number; loop?: boolean }) {
  const assembled = useAssembled(1100);
  const rest = !loop && assembled;
  return (
    <span className={`pm${loop ? " pm-loop" : ""}${rest ? " assembled" : ""}`} style={{ width: size, height: size }} aria-hidden="true">
      {MARK_PIECES.map((p) => (
        <img key={p.part} src={markImg} alt="" draggable={false} className={`pm-piece pm-${p.part}`} style={{ clipPath: p.clip }} />
      ))}
      {!loop && <img src={markImg} alt="" draggable={false} className="pm-full" />}
    </span>
  );
}
