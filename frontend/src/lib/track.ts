/** World track centerline in pixel-art tile space. */
import { TRACK_LEN, HALF_ASPHALT } from "./sim";

export type Pt = { x: number; y: number };

/** Closed loop waypoints in world pixels (chunky circuit). */
export const WORLD_POINTS: Pt[] = [
  { x: 120, y: 420 },
  { x: 220, y: 420 },
  { x: 340, y: 410 },
  { x: 460, y: 380 },
  { x: 540, y: 300 },
  { x: 580, y: 220 },
  { x: 560, y: 140 },
  { x: 480, y: 90 },
  { x: 380, y: 100 },
  { x: 320, y: 170 },
  { x: 280, y: 240 },
  { x: 220, y: 210 },
  { x: 160, y: 160 },
  { x: 100, y: 200 },
  { x: 80, y: 280 },
  { x: 120, y: 340 },
  { x: 90, y: 380 },
  { x: 100, y: 410 },
  { x: 120, y: 420 },
];

export const WORLD_W = 640;
export const WORLD_H = 512;

function dist(a: Pt, b: Pt) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

const CUM: number[] = [0];
let TOTAL = 0;
for (let i = 1; i < WORLD_POINTS.length; i++) {
  TOTAL += dist(WORLD_POINTS[i - 1], WORLD_POINTS[i]);
  CUM.push(TOTAL);
}

export function poseAt(s: number, lat: number, hdg: number): { x: number; y: number; angle: number } {
  // Negative s = still on grid behind the line (same tangent as start)
  const frac = ((s % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
  const target = (frac / TRACK_LEN) * TOTAL;
  let i = 0;
  while (i < CUM.length - 1 && CUM[i + 1] < target) i++;
  const a = WORLD_POINTS[i];
  const b = WORLD_POINTS[Math.min(i + 1, WORLD_POINTS.length - 1)];
  const seg = Math.max(0.0001, (CUM[i + 1] ?? TOTAL) - CUM[i]);
  const t = (target - CUM[i]) / seg;
  const x0 = a.x + (b.x - a.x) * t;
  const y0 = a.y + (b.y - a.y) * t;
  const tang = Math.atan2(b.y - a.y, b.x - a.x);
  const angle = tang + (hdg * Math.PI) / 180;
  const nx = Math.cos(tang + Math.PI / 2);
  const ny = Math.sin(tang + Math.PI / 2);
  const scale = 28 / HALF_ASPHALT;
  return { x: x0 + nx * lat * scale, y: y0 + ny * lat * scale, angle };
}

export function sampleCenter(steps = 120): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i <= steps; i++) {
    const p = poseAt((i / steps) * TRACK_LEN, 0, 0);
    out.push({ x: p.x, y: p.y });
  }
  return out;
}
