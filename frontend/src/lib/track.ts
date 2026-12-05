/** Large closed circuit for Ultimate Racing 2D–style top-down race. */

export type Point = { x: number; y: number };

/** World size — bigger than the camera viewport. */
export const WORLD_W = 2400;
export const WORLD_H = 1600;

/** Camera viewport (CSS pixels of the race canvas). */
export const VIEW_W = 960;
export const VIEW_H = 540;

/**
 * Racing-line waypoints (clockwise). Wide asphalt ribbon with hairpins + a chicane.
 * Inspired by a compact GP layout that fits the world with runoff room.
 */
export const TRACK_POINTS: Point[] = [
  { x: 420, y: 780 },
  { x: 520, y: 520 },
  { x: 780, y: 320 },
  { x: 1120, y: 260 },
  { x: 1480, y: 300 },
  { x: 1780, y: 420 },
  { x: 1980, y: 620 },
  { x: 2020, y: 860 },
  { x: 1880, y: 1080 },
  { x: 1600, y: 1220 },
  { x: 1280, y: 1280 },
  { x: 980, y: 1180 },
  { x: 820, y: 980 },
  { x: 700, y: 1080 },
  { x: 520, y: 1120 },
  { x: 360, y: 980 },
];

/** Half-width of asphalt from centerline (px). */
export const TRACK_HALF_W = 52;
/** Curb band outside asphalt edge. */
export const CURB_W = 10;
/** Soft runoff before hard slowdown. */
export const RUNOFF_W = 28;

export const LAPS = 3;
export const MIN_RACE_MS = 12_000;
export const MAX_RACE_MS = 240_000;

function dist(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

export type TrackSample = {
  x: number;
  y: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  s: number;
  /** Ahead curvature proxy 0..1 for AI braking. */
  bend: number;
};

function buildSamples(pts: Point[], step = 6): { samples: TrackSample[]; length: number } {
  const closed = [...pts, pts[0]!];
  const raw: Omit<TrackSample, "bend">[] = [];
  let length = 0;
  for (let i = 0; i < closed.length - 1; i++) {
    const a = closed[i]!;
    const b = closed[i + 1]!;
    const seg = dist(a, b);
    const n = Math.max(1, Math.ceil(seg / step));
    for (let k = 0; k < n; k++) {
      const t = k / n;
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      const tx = (b.x - a.x) / seg;
      const ty = (b.y - a.y) / seg;
      raw.push({
        x,
        y,
        tx,
        ty,
        nx: -ty,
        ny: tx,
        s: length + seg * t,
      });
    }
    length += seg;
  }

  const samples: TrackSample[] = raw.map((p, i) => {
    const look = raw[(i + 12) % raw.length]!;
    const cross = p.tx * look.ty - p.ty * look.tx;
    const bend = Math.min(1, Math.abs(cross) * 4);
    return { ...p, bend };
  });

  return { samples, length };
}

const built = buildSamples(TRACK_POINTS);
export const TRACK_SAMPLES = built.samples;
export const TRACK_LENGTH = built.length;

export function sampleAt(progress: number): TrackSample {
  const s = ((progress % 1) + 1) % 1;
  const target = s * TRACK_LENGTH;
  let lo = 0;
  let hi = TRACK_SAMPLES.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (TRACK_SAMPLES[mid]!.s < target) lo = mid + 1;
    else hi = mid;
  }
  return TRACK_SAMPLES[lo]!;
}

export function sampleAhead(progress: number, meters: number): TrackSample {
  return sampleAt(progress + meters / TRACK_LENGTH);
}

/** Project world point onto centerline; returns progress 0..1, lateral signed, distance. */
export function projectPoint(x: number, y: number): {
  progress: number;
  lateral: number;
  dist: number;
  sample: TrackSample;
} {
  let bestI = 0;
  let bestD = Infinity;
  // Coarse then refine — samples are dense enough for a linear scan at ~400 pts
  for (let i = 0; i < TRACK_SAMPLES.length; i += 3) {
    const p = TRACK_SAMPLES[i]!;
    const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
    if (d < bestD) {
      bestD = d;
      bestI = i;
    }
  }
  const from = Math.max(0, bestI - 4);
  const to = Math.min(TRACK_SAMPLES.length - 1, bestI + 4);
  for (let i = from; i <= to; i++) {
    const p = TRACK_SAMPLES[i]!;
    const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
    if (d < bestD) {
      bestD = d;
      bestI = i;
    }
  }
  const sample = TRACK_SAMPLES[bestI]!;
  const lateral = (x - sample.x) * sample.nx + (y - sample.y) * sample.ny;
  return {
    progress: sample.s / TRACK_LENGTH,
    lateral,
    dist: Math.sqrt(bestD),
    sample,
  };
}

export type Surface = "asphalt" | "curb" | "grass";

export function surfaceAt(distFromCenter: number): Surface {
  if (distFromCenter <= TRACK_HALF_W) return "asphalt";
  if (distFromCenter <= TRACK_HALF_W + CURB_W) return "curb";
  return "grass";
}

export function worldFromProgress(progress: number, lateral: number): {
  x: number;
  y: number;
  angle: number;
} {
  const p = sampleAt(progress);
  return {
    x: p.x + p.nx * lateral,
    y: p.y + p.ny * lateral,
    angle: Math.atan2(p.ty, p.tx),
  };
}

export function mixSeed(seed: bigint, salt: number): number {
  let x = Number((seed ^ BigInt(salt * 0x9e3779b9)) & BigInt(0xffffffff));
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return (x >>> 0) / 0xffffffff;
}

export function pathSvg(pts: Point[] = TRACK_POINTS): string {
  const closed = [...pts, pts[0]!];
  return closed.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ") + " Z";
}
