// Page-wide pointer effects, attached once: a glow that follows the cursor across cards, a 3D tilt on
// `.tilt` cards, and a ripple on buttons. Plus `burst()`, a small confetti pop used when an access request is sent.

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

let installed = false;

export function installPointerFx(): void {
  if (installed || typeof window === "undefined") return;
  installed = true;
  let tilted: HTMLElement | null = null;

  const resetTilt = () => {
    if (!tilted) return;
    tilted.style.removeProperty("--rx");
    tilted.style.removeProperty("--ry");
    tilted = null;
  };

  document.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    const target = e.target as HTMLElement | null;

    const card = target?.closest<HTMLElement>(".card, .auth-card, .fx-glow");
    if (card) {
      const r = card.getBoundingClientRect();
      card.style.setProperty("--mx", `${e.clientX - r.left}px`);
      card.style.setProperty("--my", `${e.clientY - r.top}px`);
    }

    const tilt = reducedMotion() ? null : target?.closest<HTMLElement>(".tilt") ?? null;
    if (tilt !== tilted) resetTilt();
    if (tilt) {
      tilted = tilt;
      const r = tilt.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width - 0.5;
      const py = (e.clientY - r.top) / r.height - 0.5;
      tilt.style.setProperty("--rx", `${(-py * 9).toFixed(2)}deg`);
      tilt.style.setProperty("--ry", `${(px * 11).toFixed(2)}deg`);
    }

    const parallax = target?.closest<HTMLElement>(".auth-page");
    if (parallax) {
      parallax.style.setProperty("--px", `${(e.clientX / window.innerWidth - 0.5).toFixed(3)}`);
      parallax.style.setProperty("--py", `${(e.clientY / window.innerHeight - 0.5).toFixed(3)}`);
    }
  }, { passive: true });

  document.addEventListener("pointerleave", resetTilt);

  document.addEventListener("pointerdown", (e) => {
    if (reducedMotion()) return;
    const host = (e.target as HTMLElement | null)?.closest<HTMLElement>(".btn, .nav-item, .segmented button, .tabs button, .dropdown-item");
    if (!host || (host as HTMLButtonElement).disabled) return;
    const r = host.getBoundingClientRect();
    const size = Math.max(r.width, r.height) * 2.2;
    const ripple = document.createElement("span");
    ripple.className = "ripple";
    ripple.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
    host.appendChild(ripple);
    ripple.addEventListener("animationend", () => ripple.remove());
  });
}

const BURST_COLORS = ["#1f5bf0", "#7c4dff", "#22c55e", "#f59e0b", "#ec4899", "#06b6d4"];

/** Confetti pop from a point on the screen. */
export function burst(x: number, y: number, count = 34): void {
  if (reducedMotion()) return;
  for (let i = 0; i < count; i++) {
    const p = document.createElement("span");
    p.className = "confetti";
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
    const dist = 70 + Math.random() * 130;
    p.style.cssText =
      `left:${x}px;top:${y}px;background:${BURST_COLORS[i % BURST_COLORS.length]};` +
      `--dx:${Math.cos(angle) * dist}px;--dy:${Math.sin(angle) * dist - 40}px;--rot:${Math.random() * 720 - 360}deg;` +
      `animation-delay:${Math.random() * 60}ms;${i % 3 === 0 ? "border-radius:50%;" : ""}`;
    document.body.appendChild(p);
    p.addEventListener("animationend", () => p.remove());
  }
}
