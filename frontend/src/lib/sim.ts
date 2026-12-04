/** Client race sim — mirrors the Soroban replay in src/lib.rs. */

export const TEAM_COUNT = 6;
export const GRID_SIZE = 10;
export const LAPS = 2;
export const TRACK_LEN = 80;
export const RACE_DIST = LAPS * TRACK_LEN;
export const LANE_MAX = 4;
export const MAX_TICKS = 220;
export const MAX_SPEED = 4;

export const IN_LEFT = 0;
export const IN_RIGHT = 1;
export const IN_ACCEL = 2;
export const IN_BRAKE = 3;
export const IN_COAST = 4;

export const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1] as const;

export type Car = {
  progress: number;
  lane: number;
  speed: number;
  finishedTick: number;
};

export type RaceFrame = {
  tick: number;
  cars: Car[];
  order: number[];
  playerPlace: number;
  done: boolean;
};

function mix(seed: bigint, n: bigint): bigint {
  const A = BigInt("0x9E3779B97F4A7C15");
  const B = BigInt("0xC2B2AE3D27D4EB4F");
  const C = BigInt("0x85EBCA77C2B2AE63");
  const mask = BigInt("0xFFFFFFFFFFFFFFFF");
  return (((seed * A) & mask) + ((n * B) & mask) + C) & mask;
}

export function mixU64(seed: bigint | string | number, n: number): bigint {
  return mix(BigInt(seed), BigInt(n));
}

function stepCar(car: Car, input: number) {
  if (car.finishedTick > 0) return;
  if (input === IN_LEFT) {
    if (car.lane > 0) car.lane -= 1;
    else if (car.speed > 0) car.speed -= 1;
  } else if (input === IN_RIGHT) {
    if (car.lane < LANE_MAX) car.lane += 1;
    else if (car.speed > 0) car.speed -= 1;
  } else if (input === IN_ACCEL) {
    if (car.speed < MAX_SPEED) car.speed += 1;
  } else if (input === IN_BRAKE) {
    if (car.speed > 0) car.speed -= 1;
  } else {
    if (car.speed > 2 && Number(mix(BigInt(car.progress), BigInt(car.lane)) % BigInt(5)) === 0) {
      car.speed -= 1;
    }
  }
  let step = car.speed;
  if (car.lane === 0 || car.lane === LANE_MAX) {
    if (step > 1) step -= 1;
  }
  car.progress = Math.min(car.progress + step, RACE_DIST + MAX_SPEED);
}

function aiInput(seed: bigint, carId: number, tick: number, car: Car): number {
  const n = mix(seed, BigInt(carId * 1009 + tick * 17));
  const targetLane = 1 + Number(mix(seed, BigInt(77 + carId)) % BigInt(3));
  if (car.lane < targetLane && Number(n % BigInt(3)) === 0) return IN_RIGHT;
  if (car.lane > targetLane && Number(n % BigInt(3)) === 1) return IN_LEFT;
  if (car.speed < MAX_SPEED - 1) return IN_ACCEL;
  if (Number(n % BigInt(11)) === 0) return IN_BRAKE;
  return IN_COAST;
}

function initCars(seed: bigint): Car[] {
  const cars: Car[] = [];
  for (let i = 0; i < GRID_SIZE; i++) {
    cars.push({
      progress: 0,
      lane: 1 + Number(mix(seed, BigInt(50 + i)) % BigInt(3)),
      speed: 1,
      finishedTick: 0,
    });
  }
  return cars;
}

function rank(cars: Car[]): number[] {
  const order = cars.map((_, i) => i);
  order.sort((ia, ib) => {
    const a = cars[ia];
    const b = cars[ib];
    if (a.finishedTick > 0 && b.finishedTick > 0) return a.finishedTick - b.finishedTick;
    if (a.finishedTick > 0) return -1;
    if (b.finishedTick > 0) return 1;
    return b.progress - a.progress;
  });
  return order;
}

export function createRace(seed: bigint | string | number) {
  const s = BigInt(seed);
  let cars = initCars(s);
  let tick = 0;
  const log: number[] = [];

  function snapshot(): RaceFrame {
    const order = rank(cars);
    const playerPlace = order.indexOf(0) + 1;
    const done =
      cars[0].finishedTick > 0 &&
      (cars.every((c) => c.finishedTick > 0) || tick >= cars[0].finishedTick + 30 || tick >= MAX_TICKS);
    return {
      tick,
      cars: cars.map((c) => ({ ...c })),
      order,
      playerPlace,
      done,
    };
  }

  function step(playerInput: number): RaceFrame {
    if (tick >= MAX_TICKS) return snapshot();
    const inp = Math.max(0, Math.min(IN_COAST, playerInput | 0));
    log.push(inp);

    const next = cars.map((c) => ({ ...c }));
    stepCar(next[0], inp);
    for (let i = 1; i < GRID_SIZE; i++) {
      stepCar(next[i], aiInput(s, i, tick, next[i]));
    }

    for (let i = 0; i < GRID_SIZE; i++) {
      for (let j = i + 1; j < GRID_SIZE; j++) {
        if (next[i].finishedTick > 0 || next[j].finishedTick > 0) continue;
        if (
          next[i].lane === next[j].lane &&
          Math.floor(next[i].progress / 2) === Math.floor(next[j].progress / 2)
        ) {
          if (next[i].progress >= next[j].progress) {
            if (next[j].lane < LANE_MAX) next[j].lane += 1;
            else if (next[j].lane > 0) next[j].lane -= 1;
            if (next[j].speed > 0) next[j].speed -= 1;
          }
        }
      }
    }

    tick += 1;
    for (const c of next) {
      if (c.finishedTick === 0 && c.progress >= RACE_DIST) c.finishedTick = tick;
    }
    cars = next;
    return snapshot();
  }

  return {
    step,
    snapshot,
    getLog: () => [...log],
    getSeed: () => s,
  };
}

export function progressToLap(progress: number): number {
  return Math.min(LAPS, Math.floor(progress / TRACK_LEN) + 1);
}

export function pointsForPlace(place: number): number {
  if (place >= 1 && place <= 10) return POINTS[place - 1];
  return 0;
}

/** Map progress+lane onto an oval for canvas drawing. */
export function trackPoint(
  progress: number,
  lane: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
): { x: number; y: number; angle: number } {
  const t = ((progress % TRACK_LEN) / TRACK_LEN) * Math.PI * 2 - Math.PI / 2;
  const laneOffset = (lane - LANE_MAX / 2) * 10;
  const rxi = rx - 28 + laneOffset;
  const ryi = ry - 28 + laneOffset * 0.55;
  return {
    x: cx + Math.cos(t) * rxi,
    y: cy + Math.sin(t) * ryi,
    angle: t + Math.PI / 2,
  };
}

