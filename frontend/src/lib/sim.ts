/** Fixed-step integer physics — must match src/lib.rs exactly. */

export const TEAM_COUNT = 10;
export const GRID_SIZE = 10;
export const LAPS = 2;
export const TRACK_LEN = 3200;
export const RACE_DIST = LAPS * TRACK_LEN;
export const SECTORS = 4;
export const SECTOR_LEN = TRACK_LEN / SECTORS;
export const MIN_LAP_TICKS = 400;
export const MIN_RACE_TICKS = 1000;
export const MAX_TICKS = 5000;

export const HALF_ASPHALT = 48;
export const BARRIER = 78;
export const MAX_SPEED = 6;
export const ACCEL = 1;
export const BRAKE = 3;
export const DRAG = 1;
export const GRIP = 3;
export const GRASS_DRAG = 2;

export const MIN_REACTION_MS = 100;
export const JUMP_PENALTY_PLACES = 3;
export const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1] as const;

export function packInput(steer: number, throttle: number): number {
  return (steer & 3) | ((throttle & 3) << 2);
}
export function unpackSteer(code: number): number {
  return code & 3;
}
export function unpackThrottle(code: number): number {
  return (code >> 2) & 3;
}

export type Car = {
  s: number;
  lat: number;
  hdg: number;
  spd: number;
  lap: number;
  nextSector: number;
  lapStartTick: number;
  finishedTick: number;
};

export type RaceFrame = {
  tick: number;
  cars: Car[];
  order: number[];
  playerPlace: number;
  done: boolean;
  jumped: boolean;
  reactionMs: number;
};

function mix(seed: bigint, n: bigint): bigint {
  const A = BigInt("0x9E3779B97F4A7C15");
  const B = BigInt("0xC2B2AE3D27D4EB4F");
  const C = BigInt("0x85EBCA77C2B2AE63");
  const mask = BigInt("0xFFFFFFFFFFFFFFFF");
  return (((seed * A) & mask) + ((n * B) & mask) + C) & mask;
}

function isin(deg: number): number {
  const d = Math.max(-90, Math.min(90, deg));
  return Math.trunc((d * 100) / 90);
}
function icos(deg: number): number {
  const ad = Math.max(0, Math.min(90, Math.abs(deg)));
  return Math.trunc(((90 - ad) * 100) / 90);
}

export function curvatureAt(s: number): number {
  const p = ((s % TRACK_LEN) + TRACK_LEN) % TRACK_LEN;
  if (p >= 1600 && p < 2100) return 8;
  if (p >= 2100 && p < 2600) return 6;
  if (p >= 2600 && p < 3000) return 7;
  if (p >= 700 && p < 1100) return 4;
  return 1;
}

function updateSectors(car: Car, tick: number) {
  if (car.finishedTick > 0 || car.s < 0) return;
  const absS = car.s;
  const target = car.lap * TRACK_LEN + (car.nextSector + 1) * SECTOR_LEN;
  if (absS < target) return;
  if (car.nextSector + 1 < SECTORS) {
    car.nextSector += 1;
    return;
  }
  if (tick - car.lapStartTick < MIN_LAP_TICKS) {
    const hold = (car.lap + 1) * TRACK_LEN - 1;
    if (car.s > hold) car.s = hold;
    return;
  }
  car.lap += 1;
  car.nextSector = 0;
  car.lapStartTick = tick;
  if (car.lap >= LAPS) {
    car.finishedTick = tick;
    car.s = RACE_DIST;
  }
}

function stepCar(car: Car, steer: number, throttle: number, tick: number) {
  if (car.finishedTick > 0) return;
  let turn = 2;
  if (car.spd < 3) turn = 5;
  else if (car.spd < 5) turn = 3;
  if (steer === 0) car.hdg -= turn;
  else if (steer === 2) car.hdg += turn;
  if (car.hdg > 0) car.hdg = Math.max(0, car.hdg - GRIP);
  else if (car.hdg < 0) car.hdg = Math.min(0, car.hdg + GRIP);
  car.hdg = Math.max(-50, Math.min(50, car.hdg));

  if (throttle === 2) car.spd += ACCEL;
  else if (throttle === 0) car.spd -= BRAKE;
  else car.spd -= DRAG;

  const alat = Math.abs(car.lat);
  if (alat > HALF_ASPHALT) {
    car.spd -= GRASS_DRAG;
    if (alat > BARRIER) {
      car.lat = car.lat > 0 ? BARRIER - 2 : -(BARRIER - 2);
      car.hdg = -Math.trunc(car.hdg / 2);
      car.spd = Math.max(0, Math.trunc(car.spd / 2));
    }
  }
  const curv = curvatureAt(Math.max(0, car.s));
  if (car.spd > 4 && curv >= 6 && Math.abs(car.hdg) < 10) car.spd -= 1;
  car.spd = Math.max(0, Math.min(MAX_SPEED, car.spd));

  const forward = Math.trunc((car.spd * icos(car.hdg)) / 100);
  const lateral = Math.trunc((car.spd * isin(car.hdg)) / 100);
  car.s += forward;
  car.lat = Math.max(-(BARRIER + 4), Math.min(BARRIER + 4, car.lat + lateral));
  updateSectors(car, tick);
}

function aiInput(seed: bigint, carId: number, tick: number, car: Car): [number, number] {
  const n = mix(seed, BigInt(carId * 1009 + tick * 17));
  const curv = curvatureAt(Math.max(0, car.s));
  const targetSpd = curv >= 7 ? 3 : curv >= 5 ? 4 : 5;
  const targetLat =
    curv >= 6 ? (Number(n % BigInt(2)) === 0 ? -12 : 12) : Number(mix(seed, BigInt(40 + carId)) % BigInt(21)) - 10;
  let steer = 1;
  if (car.lat > targetLat + 5 || car.hdg > 8) steer = 0;
  else if (car.lat < targetLat - 5 || car.hdg < -8) steer = 2;
  if (car.hdg > 14) steer = 0;
  else if (car.hdg < -14) steer = 2;
  let throttle = 1;
  if (car.spd > targetSpd) throttle = 0;
  else if (car.spd < targetSpd) throttle = 2;
  return [steer, throttle];
}

function rank(cars: Car[]): number[] {
  const order = cars.map((_, i) => i);
  order.sort((ia, ib) => {
    const a = cars[ia];
    const b = cars[ib];
    if (a.finishedTick > 0 && b.finishedTick > 0) return a.finishedTick - b.finishedTick;
    if (a.finishedTick > 0) return -1;
    if (b.finishedTick > 0) return 1;
    if (a.lap !== b.lap) return b.lap - a.lap;
    return b.s - a.s;
  });
  return order;
}

export function createRace(seed: bigint | string | number, reactionMs = 200) {
  const s = BigInt(seed);
  const jumped = reactionMs === 0;
  let cars: Car[] = [];
  for (let i = 0; i < GRID_SIZE; i++) {
    const row = Math.floor(i / 2);
    const col = i % 2;
    cars.push({
      s: -(row * 36 + 8),
      lat: col === 0 ? -22 : 22,
      hdg: 0,
      spd: jumped && i === 0 ? 0 : 2,
      lap: 0,
      nextSector: 0,
      lapStartTick: 0,
      finishedTick: 0,
    });
  }
  let tick = 0;
  const driveLog: number[] = [];

  function snapshot(): RaceFrame {
    const order = rank(cars);
    let playerPlace = order.indexOf(0) + 1;
    if (jumped) playerPlace = Math.min(GRID_SIZE, playerPlace + JUMP_PENALTY_PLACES);
    const done =
      cars[0].finishedTick > 0 &&
      (cars.every((c) => c.finishedTick > 0) || tick >= cars[0].finishedTick + 120 || tick >= MAX_TICKS);
    return {
      tick,
      cars: cars.map((c) => ({ ...c })),
      order,
      playerPlace,
      done,
      jumped,
      reactionMs,
    };
  }

  function step(steer: number, throttle: number): RaceFrame {
    if (tick >= MAX_TICKS) return snapshot();
    const st = Math.max(0, Math.min(2, steer | 0));
    let th = Math.max(0, Math.min(2, throttle | 0));
    driveLog.push(packInput(st, th));
    if (jumped && tick < 50 && th === 2) th = 1;
    const next = cars.map((c) => ({ ...c }));
    stepCar(next[0], st, th, tick);
    for (let i = 1; i < GRID_SIZE; i++) {
      const [as, at] = aiInput(s, i, tick, next[i]);
      stepCar(next[i], as, at, tick);
    }
    for (let i = 0; i < GRID_SIZE; i++) {
      for (let j = i + 1; j < GRID_SIZE; j++) {
        if (next[i].finishedTick > 0 || next[j].finishedTick > 0) continue;
        const ds = Math.abs(next[i].s - next[j].s);
        const dlat = Math.abs(next[i].lat - next[j].lat);
        if (ds < 20 && dlat < 18) {
          if (next[i].s >= next[j].s) {
            next[j].lat += next[j].lat >= 0 ? 8 : -8;
            next[j].spd = Math.max(0, next[j].spd - 1);
          } else {
            next[i].lat += next[i].lat >= 0 ? 8 : -8;
            next[i].spd = Math.max(0, next[i].spd - 1);
          }
        }
      }
    }
    tick += 1;
    cars = next;
    return snapshot();
  }

  function getLog(): number[] {
    return [reactionMs, ...driveLog];
  }

  return { step, snapshot, getLog, getSeed: () => s, jumped, reactionMs };
}

export function progressToLap(car: Car): number {
  return Math.min(LAPS, Math.max(1, car.lap + (car.finishedTick > 0 ? 0 : 1)));
}

export function pointsForPlace(place: number): number {
  if (place >= 1 && place <= 10) return POINTS[place - 1];
  return 0;
}

export function speedKmh(spd: number): number {
  return Math.round((spd / MAX_SPEED) * 310);
}
