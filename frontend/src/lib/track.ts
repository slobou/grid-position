/** Karting-style circuit centerline (normalized 0..1 coords). */

export type Pt = { x: number; y: number };

/** Closed loop with hairpin, chicane, S-bends, long straight. */
export const TRACK_POINTS: Pt[] = [
  { x: 0.18, y: 0.72 },
  { x: 0.32, y: 0.72 },
  { x: 0.48, y: 0.70 },
  { x: 0.62, y: 0.62 },
  { x: 0.72, y: 0.48 },
  { x: 0.78, y: 0.34 }, // into hairpin
  { x: 0.76, y: 0.22 },
  { x: 0.66, y: 0.16 },
  { x: 0.54, y: 0.18 },
  { x: 0.46, y: 0.28 }, // S
  { x: 0.40, y: 0.38 },
  { x: 0.32, y: 0.34 },
  { x: 0.24, y: 0.28 },
  { x: 0.16, y: 0.34 },
  { x: 0.14, y: 0.46 }, // chicane
  { x: 0.20, y: 0.54 },
  { x: 0.14, y: 0.60 },
  { x: 0.12, y: 0.68 },
  { x: 0.18, y: 0.72 },
];

function dist(a: Pt, b: Pt) {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.hypot(dx, dy);
}

/** Cumulative lengths along the loop (normalized progress 0..1). */
function buildCum(): { pts: Pt[]; cum: number[]; total: number } {
  const pts = TRACK_POINTS;
  const cum = [0];
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += dist(pts[i - 1], pts[i]);
    cum.push(total);
  }
  return { pts, cum, total };
}

const PATH = buildCum();

export function trackPose(
  progress: number,
  lane: number,
  laneMax: number,
  trackLen: number,
  w: number,
  h: number,
): { x: number; y: number; angle: number } {
  const lapFrac = (progress % trackLen) / trackLen;
  const target = lapFrac * PATH.total;
  let i = 0;
  while (i < PATH.cum.length - 1 && PATH.cum[i + 1] < target) i++;
  const a = PATH.pts[i];
  const b = PATH.pts[Math.min(i + 1, PATH.pts.length - 1)];
  const segStart = PATH.cum[i];
  const segLen = Math.max(0.0001, (PATH.cum[i + 1] ?? PATH.total) - segStart);
  const t = (target - segStart) / segLen;
  const x0 = a.x + (b.x - a.x) * t;
  const y0 = a.y + (b.y - a.y) * t;
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  // Lateral offset by lane
  const half = laneMax / 2;
  const offset = (lane - half) * (14 / Math.min(w, h));
  const nx = Math.cos(angle + Math.PI / 2) * offset;
  const ny = Math.sin(angle + Math.PI / 2) * offset;
  return {
    x: (x0 + nx) * w,
    y: (y0 + ny) * h,
    angle,
  };
}

export function sampleCenterline(w: number, h: number, steps = 80): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= steps; i++) {
    const pose = trackPose((i / steps) * 120, 2, 4, 120, w, h);
    out.push({ x: pose.x, y: pose.y });
  }
  return out;
}

/** Corner indices (approx) for kerb highlighting along the polyline. */
export const KERB_SEGMENTS = [
  [4, 8], // hairpin
  [9, 13], // S
  [14, 17], // chicane
];
