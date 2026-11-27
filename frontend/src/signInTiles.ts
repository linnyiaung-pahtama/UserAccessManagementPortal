// Where the application tiles float around the sign-in card. Used by the sign-in page (components/AuthShell.tsx) and
// by the admin's live preview (pages/admin/SignInTilesModal.tsx), so the preview matches the real page.

/** Most tiles the sign-in page shows. The server enforces the same limit (backend schemas.SIGN_IN_TILES_MAX). */
export const SIGN_IN_TILES_MAX = 12; // 6 per side: more starts to crowd a laptop-height screen

export interface TileSpot {
  side: "left" | "right";
  x: number; // distance from that side's page edge, in %
  y: number; // vertical centre, in % of the page height
  depth: number; // parallax strength (follows the pointer)
  label: string; // e.g. "Left · top", shown to admins
}

const EDGE = [6, 2.5, 8.5, 3, 7]; // zig-zag from the edge, so the tiles don't line up stiffly
const DEPTH = [46, -34, 60, -50, 38, -58, 30, -42, 52, -36];

/** Vertical centres for k tiles on one side, spread from top to bottom. */
function rows(k: number): number[] {
  if (k <= 0) return [];
  if (k === 1) return [30];
  const start = k >= 5 ? 13 : k === 2 ? 22 : 18;
  return Array.from({ length: k }, (_, j) => start + (j * (100 - 2 * start)) / (k - 1));
}

function rowName(j: number, k: number): string {
  if (k === 1) return "";
  if (k === 2) return j === 0 ? "top" : "bottom";
  if (k === 3) return ["top", "middle", "bottom"][j];
  return `${j + 1} of ${k}`;
}

/** The places of n tiles, in order: 1st left, 2nd right, 3rd left … each side spread evenly top to bottom. */
export function tileSpots(n: number): TileSpot[] {
  const count = Math.max(0, Math.min(n, SIGN_IN_TILES_MAX));
  const perSide = { left: Math.ceil(count / 2), right: Math.floor(count / 2) };
  const ys = { left: rows(perSide.left), right: rows(perSide.right) };
  return Array.from({ length: count }, (_, i) => {
    const side = i % 2 === 0 ? "left" : "right";
    const j = Math.floor(i / 2);
    const where = rowName(j, perSide[side]);
    return {
      side,
      x: EDGE[j % EDGE.length],
      y: ys[side][j] - (side === "right" ? 1.5 : 0),
      depth: DEPTH[i % DEPTH.length],
      label: (side === "left" ? "Left" : "Right") + (where ? ` · ${where}` : ""),
    };
  });
}

/** "4 tiles: 2 on each side" style summary for admins. */
export function spreadText(n: number): string {
  if (n === 0) return "No tiles: the sign-in card stands on its own.";
  if (n === 1) return "1 tile, on the left.";
  const left = Math.ceil(n / 2), right = Math.floor(n / 2);
  return left === right ? `${n} tiles: ${left} on each side.` : `${n} tiles: ${left} on the left, ${right} on the right.`;
}
