/** Client race sim — mirrors the Soroban replay in src/lib.rs. */

export const TEAM_COUNT = 10;
export const GRID_SIZE = 10;
export const LAPS = 2;
export const TRACK_LEN = 120;
export const RACE_DIST = LAPS * TRACK_LEN;
export const LANE_MAX = 4;
export const MAX_TICKS = 280;
export const MAX_SPEED = 4;

export const IN_LEFT = 0;
export const IN_RIGHT = 1;
export const IN_ACCEL = 2;
export const IN_BRAKE = 3;
export const IN_COAST = 4;

export const MIN_REACTION_MS = 100;
export const JUMP_PENALTY_PLACES = 3;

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

function stepCar(car: Car, input: number) {
  if (car.finishedTick > 0) return;
  if (input === IN_LEFT) {
    if (car.lane > 0) car.lane -= 1;
    else if (car.speed > 0) car.speed = Math.max(0, car.speed - 2);
  } else if (input === IN_RIGHT) {
    if (car.lane < LANE_MAX) car.lane += 1;
    else if (car.speed > 0) car.speed = Math.max(0, car.speed - 2);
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

function aiInput(seed: bigint, carId: number, tick: number, car: Car, all: Car[]): number {
  const n = mix(seed, BigInt(carId * 1009 + tick * 17));
  let targetLane = 2;
  for (const other of all) {
    if (other.finishedTick > 0) continue;
    if (other.progress > car.progress && other.progress < car.progress + 8 && other.lane === car.lane) {
      targetLane = car.lane <= 2 ? 3 : 1;
      break;
    }
  }
  for (const other of all) {
    if (other.progress + 4 >= car.progress && other.progress < car.progress && Number(n % BigInt(4)) === 0) {
      targetLane = 2;
      break;
    }
  }
  if (car.lane < targetLane && Number(n % BigInt(3)) === 0) return IN_RIGHT;
  if (car.lane > targetLane && Number(n % BigInt(3)) === 1) return IN_LEFT;
  const seg = car.progress % Math.floor(TRACK_LEN / 4);
  if (seg > Math.floor(TRACK_LEN / 4) - 6 && car.speed > 2 && Number(n % BigInt(2)) === 0) return IN_BRAKE;
  if (car.speed < MAX_SPEED) return IN_ACCEL;
  if (Number(n % BigInt(13)) === 0) return IN_BRAKE;
  return IN_COAST;
}

function initCars(seed: bigint, jumped: boolean): Car[] {
  const cars: Car[] = [];
  for (let i = 0; i < GRID_SIZE; i++) {
    cars.push({
      progress: 0,
      lane: 1 + Number(mix(seed, BigInt(50 + i)) % BigInt(3)),
      speed: jumped && i === 0 ? 0 : 1,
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

export function createRace(seed: bigint | string | number, reactionMs = 200) {
  const s = BigInt(seed);
  const jumped = reactionMs === 0;
  let cars = initCars(s, jumped);
  let tick = 0;
  const driveLog: number[] = [];

  function snapshot(): RaceFrame {
    let order = rank(cars);
    let playerPlace = order.indexOf(0) + 1;
    if (jumped) playerPlace = Math.min(GRID_SIZE, playerPlace + JUMP_PENALTY_PLACES);
    // Recompute displayed order label only for player penalty visually — keep order for standings raw
    const done =
      cars[0].finishedTick > 0 &&
      (cars.every((c) => c.finishedTick > 0) || tick >= cars[0].finishedTick + 40 || tick >= MAX_TICKS);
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

  function step(playerInput: number): RaceFrame {
    if (tick >= MAX_TICKS) return snapshot();
    const inp = Math.max(0, Math.min(IN_COAST, playerInput | 0));
    driveLog.push(inp);

    const next = cars.map((c) => ({ ...c }));
    let playerInp = inp;
    if (jumped && tick < 25 && inp === IN_ACCEL) playerInp = IN_COAST;
    stepCar(next[0], playerInp);
    for (let i = 1; i < GRID_SIZE; i++) {
      stepCar(next[i], aiInput(s, i, tick, next[i], next));
    }

    for (let i = 0; i < GRID_SIZE; i++) {
      for (let j = i + 1; j < GRID_SIZE; j++) {
        if (next[i].finishedTick > 0 || next[j].finishedTick > 0) continue;
        const sameLane = next[i].lane === next[j].lane;
        const close = Math.abs(next[i].progress - next[j].progress) <= 2;
        if (sameLane && close) {
          const front = next[i].progress >= next[j].progress ? i : j;
          const back = front === i ? j : i;
          if (next[back].lane < LANE_MAX && Number(mix(s, BigInt(tick + back)) % BigInt(2)) === 0) {
            next[back].lane += 1;
          } else if (next[back].lane > 0) {
            next[back].lane -= 1;
          }
          if (next[back].speed > 0) next[back].speed -= 1;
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

  /** Full log for submit_race: [reaction_ms, ...drive ticks] */
  function getLog(): number[] {
    return [reactionMs, ...driveLog];
  }

  return {
    step,
    snapshot,
    getLog,
    getSeed: () => s,
    jumped,
    reactionMs,
  };
}

export function progressToLap(progress: number): number {
  return Math.min(LAPS, Math.floor(progress / TRACK_LEN) + 1);
}

export function pointsForPlace(place: number): number {
  if (place >= 1 && place <= 10) return POINTS[place - 1];
  return 0;
}
