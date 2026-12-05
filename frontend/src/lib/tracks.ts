/** Multi-circuit definitions for top-down F1-style races (educational layouts). */

export type Point = { x: number; y: number };

export type TrackDef = {
  id: number;
  slug: string;
  name: string;
  short: string;
  /** Educational homage — not an official licensed layout. */
  blurb: string;
  worldW: number;
  worldH: number;
  halfW: number;
  points: Point[];
  /** Pit lane offset along start (progress 0). */
  pitSide: 1 | -1;
};

export const VIEW_W = 960;
export const VIEW_H = 540;
export const LAPS = 3;
export const MIN_RACE_MS = 12_000;
export const MAX_RACE_MS = 240_000;
export const CURB_W = 12;
export const RUNOFF_W = 36;

/**
 * Pixel-homage circuits — every layout is a simple closed loop.
 * No centerline crossings; far sections keep ≥ 2·(halfW+RUNOFF) clearance.
 */
export const TRACKS: TrackDef[] = [
  {
    id: 0,
    slug: "monza",
    name: "Monza Park",
    short: "MNZ",
    blurb: "Long straights, hard braking zones — Temple of Speed vibe.",
    worldW: 2800,
    worldH: 1900,
    halfW: 70,
    pitSide: 1,
    // Rettifilo → mild chicane → Lesmos → Ascari → Parabolica (no infield cut-across)
    points: [
      { x: 520, y: 1480 },
      { x: 980, y: 1480 },
      { x: 1180, y: 1420 },
      { x: 1280, y: 1320 },
      { x: 1180, y: 1240 },
      { x: 1400, y: 1220 },
      { x: 1900, y: 1240 },
      { x: 2280, y: 1120 },
      { x: 2440, y: 900 },
      { x: 2380, y: 640 },
      { x: 2140, y: 460 },
      { x: 1760, y: 380 },
      { x: 1280, y: 360 },
      { x: 820, y: 440 },
      { x: 560, y: 640 },
      { x: 460, y: 900 },
      { x: 480, y: 1200 },
      { x: 520, y: 1400 },
    ],
  },
  {
    id: 1,
    slug: "silverstone",
    name: "Silverstone Wing",
    short: "SIL",
    blurb: "Fast sweepers and a technical infield — Maggotts energy.",
    worldW: 2800,
    worldH: 1900,
    halfW: 72,
    pitSide: -1,
    // Outer wing with a shallow Maggotts kink — stays clear of the far rail
    points: [
      { x: 520, y: 1000 },
      { x: 640, y: 560 },
      { x: 1040, y: 320 },
      { x: 1500, y: 280 },
      { x: 1960, y: 360 },
      { x: 2320, y: 560 },
      { x: 2480, y: 860 },
      { x: 2360, y: 1180 },
      { x: 1980, y: 1420 },
      { x: 1480, y: 1520 },
      { x: 1040, y: 1440 },
      { x: 780, y: 1220 },
      { x: 700, y: 1020 },
      { x: 760, y: 900 },
      { x: 640, y: 860 },
    ],
  },
  {
    id: 2,
    slug: "interlagos",
    name: "Interlagos Bowl",
    short: "INT",
    blurb: "Elevation mood in flat pixels — Senna S and a climbing back.",
    worldW: 2400,
    worldH: 1700,
    halfW: 70,
    pitSide: 1,
    points: [
      { x: 520, y: 980 },
      { x: 480, y: 700 },
      { x: 620, y: 420 },
      { x: 980, y: 300 },
      { x: 1320, y: 340 },
      { x: 1580, y: 520 },
      { x: 1680, y: 780 },
      { x: 1580, y: 1040 },
      { x: 1780, y: 1220 },
      { x: 1500, y: 1380 },
      { x: 1100, y: 1420 },
      { x: 780, y: 1320 },
      { x: 620, y: 1180 },
    ],
  },
  {
    id: 3,
    slug: "monaco",
    name: "Monaco Harbor",
    short: "MON",
    blurb: "Tight walls, short run-off — precision over power.",
    worldW: 2200,
    worldH: 1600,
    halfW: 58,
    pitSide: -1,
    points: [
      { x: 420, y: 880 },
      { x: 560, y: 620 },
      { x: 820, y: 420 },
      { x: 1180, y: 340 },
      { x: 1500, y: 400 },
      { x: 1720, y: 560 },
      { x: 1800, y: 780 },
      { x: 1680, y: 980 },
      { x: 1480, y: 1120 },
      { x: 1200, y: 1220 },
      { x: 920, y: 1180 },
      { x: 720, y: 1040 },
      { x: 580, y: 980 },
      { x: 500, y: 900 },
    ],
  },
  {
    id: 4,
    slug: "suzuka",
    name: "Suzuka Figure",
    short: "SUZ",
    blurb: "Flowing esses and a spoon curve — rhythm circuit.",
    worldW: 2800,
    worldH: 1900,
    halfW: 68,
    pitSide: 1,
    // Homage esses along the north rail — no figure-8 cross
    points: [
      { x: 500, y: 1100 },
      { x: 540, y: 720 },
      { x: 720, y: 460 },
      { x: 1000, y: 340 },
      { x: 1240, y: 380 },
      { x: 1380, y: 480 },
      { x: 1520, y: 400 },
      { x: 1700, y: 360 },
      { x: 1960, y: 400 },
      { x: 2240, y: 520 },
      { x: 2440, y: 720 },
      { x: 2500, y: 980 },
      { x: 2360, y: 1240 },
      { x: 2040, y: 1420 },
      { x: 1600, y: 1500 },
      { x: 1120, y: 1460 },
      { x: 780, y: 1320 },
      { x: 560, y: 1180 },
    ],
  },
];

export const TRACK_COUNT = TRACKS.length;

export function trackById(id: number): TrackDef {
  return TRACKS[((id % TRACKS.length) + TRACKS.length) % TRACKS.length]!;
}

function segOrient(a: Point, b: Point, c: Point): number {
  return (b.y - a.y) * (c.x - b.x) - (b.x - a.x) * (c.y - b.y);
}

function onSegment(a: Point, b: Point, c: Point): boolean {
  return (
    Math.min(a.x, b.x) <= c.x + 1e-6 &&
    c.x <= Math.max(a.x, b.x) + 1e-6 &&
    Math.min(a.y, b.y) <= c.y + 1e-6 &&
    c.y <= Math.max(a.y, b.y) + 1e-6
  );
}

function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  const o1 = segOrient(a, b, c);
  const o2 = segOrient(a, b, d);
  const o3 = segOrient(c, d, a);
  const o4 = segOrient(c, d, b);
  if (o1 * o2 < 0 && o3 * o4 < 0) return true;
  if (Math.abs(o1) < 1e-9 && onSegment(a, b, c)) return true;
  if (Math.abs(o2) < 1e-9 && onSegment(a, b, d)) return true;
  if (Math.abs(o3) < 1e-9 && onSegment(c, d, a)) return true;
  if (Math.abs(o4) < 1e-9 && onSegment(c, d, b)) return true;
  return false;
}

/**
 * Dev-time guard: centerline is a simple loop (no non-adjacent crossings), and
 * ribbon + run-off of far sections do not overlap. Nearby hairpins/chicanes are allowed.
 */
export function assertSimpleTrackLayouts(tracks: TrackDef[] = TRACKS): void {
  const step = 12;
  for (const track of tracks) {
    const pts = track.points;
    const n = pts.length;
    if (n < 4) throw new Error(`Track ${track.slug}: need ≥4 points`);

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const adj = j === i + 1 || (i === 0 && j === n - 1);
        if (adj) continue;
        const a = pts[i]!;
        const b = pts[(i + 1) % n]!;
        const c = pts[j]!;
        const d = pts[(j + 1) % n]!;
        const share =
          dist(a, c) < 1e-6 || dist(a, d) < 1e-6 || dist(b, c) < 1e-6 || dist(b, d) < 1e-6;
        if (!share && segmentsIntersect(a, b, c, d)) {
          throw new Error(`Track ${track.slug}: centerline crosses (segs ${i} & ${j})`);
        }
      }
    }

    const clearNeed = 2 * (track.halfW + RUNOFF_W);
    const dens: { x: number; y: number; s: number }[] = [];
    let length = 0;
    for (let i = 0; i < n; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % n]!;
      const L = dist(a, b);
      const count = Math.max(1, Math.ceil(L / step));
      for (let k = 0; k < count; k++) {
        dens.push({
          x: a.x + ((b.x - a.x) * k) / count,
          y: a.y + ((b.y - a.y) * k) / count,
          s: length + (L * k) / count,
        });
      }
      length += L;
    }
    const alongSkip = Math.max(clearNeed * 2.2, length * 0.12);
    for (let i = 0; i < dens.length; i++) {
      for (let j = i + 1; j < dens.length; j++) {
        let along = Math.abs(dens[j]!.s - dens[i]!.s);
        along = Math.min(along, length - along);
        if (along < alongSkip) continue;
        const d = dist(dens[i]!, dens[j]!);
        if (d < clearNeed) {
          throw new Error(
            `Track ${track.slug}: ribbon overlap (d=${d.toFixed(1)} < ${clearNeed} at along=${along.toFixed(0)})`,
          );
        }
      }
    }
  }
}

if (process.env.NODE_ENV !== "production") {
  assertSimpleTrackLayouts();
}

export type TrackSample = {
  x: number;
  y: number;
  tx: number;
  ty: number;
  nx: number;
  ny: number;
  s: number;
  bend: number;
};

export type BuiltTrack = {
  def: TrackDef;
  samples: TrackSample[];
  length: number;
  path: Path2D;
  pathD: string;
};

function dist(a: Point, b: Point): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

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
      const tx = (b.x - a.x) / seg;
      const ty = (b.y - a.y) / seg;
      raw.push({
        x: a.x + (b.x - a.x) * t,
        y: a.y + (b.y - a.y) * t,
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
    const look = raw[(i + 14) % raw.length]!;
    const cross = p.tx * look.ty - p.ty * look.tx;
    return { ...p, bend: Math.min(1, Math.abs(cross) * 4) };
  });
  return { samples, length };
}

/** Open loop (no Z) so thick strokes follow the ribbon instead of closing as a filled polygon. */
function pathD(pts: Point[]): string {
  const closed = [...pts, pts[0]!];
  return closed.map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
}

const cache = new Map<number, BuiltTrack>();

/** Bust cache when layouts change during hot reload. */
export function clearTrackCache() {
  cache.clear();
}

export function buildTrack(id: number): BuiltTrack {
  const hit = cache.get(id);
  if (hit) return hit;
  const def = trackById(id);
  const { samples, length } = buildSamples(def.points);
  const d = pathD(def.points);
  const built: BuiltTrack = { def, samples, length, path: new Path2D(d), pathD: d };
  cache.set(id, built);
  return built;
}

export function sampleAt(built: BuiltTrack, progress: number): TrackSample {
  const s = ((progress % 1) + 1) % 1;
  const target = s * built.length;
  let lo = 0;
  let hi = built.samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (built.samples[mid]!.s < target) lo = mid + 1;
    else hi = mid;
  }
  return built.samples[lo]!;
}

export function sampleAhead(built: BuiltTrack, progress: number, meters: number): TrackSample {
  return sampleAt(built, progress + meters / built.length);
}

export function projectPoint(
  built: BuiltTrack,
  x: number,
  y: number,
): { progress: number; lateral: number; dist: number; sample: TrackSample } {
  let bestI = 0;
  let bestD = Infinity;
  const samples = built.samples;
  for (let i = 0; i < samples.length; i += 3) {
    const p = samples[i]!;
    const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
    if (d < bestD) {
      bestD = d;
      bestI = i;
    }
  }
  const from = Math.max(0, bestI - 5);
  const to = Math.min(samples.length - 1, bestI + 5);
  for (let i = from; i <= to; i++) {
    const p = samples[i]!;
    const d = (p.x - x) * (p.x - x) + (p.y - y) * (p.y - y);
    if (d < bestD) {
      bestD = d;
      bestI = i;
    }
  }
  const sample = samples[bestI]!;
  const lateral = (x - sample.x) * sample.nx + (y - sample.y) * sample.ny;
  return { progress: sample.s / built.length, lateral, dist: Math.sqrt(bestD), sample };
}

export type Surface = "asphalt" | "curb" | "grass";

export function surfaceAt(halfW: number, distFromCenter: number): Surface {
  if (distFromCenter <= halfW) return "asphalt";
  if (distFromCenter <= halfW + CURB_W) return "curb";
  return "grass";
}

export function worldFromProgress(built: BuiltTrack, progress: number, lateral: number) {
  const p = sampleAt(built, progress);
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
