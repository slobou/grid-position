/** Closed circuit centerline + half-width for pixel race. */

export type Point = { x: number; y: number };

/** Costa Rica–inspired oval with chicane. Viewbox 0..640 × 0..360. */
export const TRACK_POINTS: Point[] = [
  { x: 100, y: 180 },
  { x: 140, y: 90 },
  { x: 280, y: 55 },
  { x: 420, y: 70 },
  { x: 520, y: 120 },
  { x: 560, y: 180 },
  { x: 520, y: 250 },
  { x: 420, y: 300 },
  { x: 300, y: 310 },
  { x: 220, y: 280 },
  { x: 180, y: 220 },
  { x: 140, y: 250 },
  { x: 100, y: 220 },
];

export const TRACK_HALF_W = 28;
export const VIEW_W = 640;
export const VIEW_H = 360;
export const LAPS = 2;
export const MIN_RACE_MS = 12_000;
export const MAX_RACE_MS = 240_000;

function dist(a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  return Math.hypot(dx, dy);
}

export type TrackSample = {
  x: number;
  y: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  s: number;
};

function buildSamples(pts: Point[], step = 4): { samples: TrackSample[]; length: number } {
  const closed = [...pts, pts[0]!];
  const samples: TrackSample[] = [];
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
      samples.push({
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

export function rivalRaceMs(seed: bigint, index: number): number {
  const u = mixSeed(seed, 40 + index * 17);
  return Math.floor(MIN_RACE_MS + 8_000 + u * 55_000);
}
