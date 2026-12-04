/** Mirrors contract rival_reaction / rank_grid for the race animation. */

export const GRID_SIZE = 10;
export const JUMP_RANK_MS = 9999;
export const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];

function toBig(seed: bigint | number): bigint {
  return typeof seed === "bigint" ? seed : BigInt(seed);
}

function mix(seed: bigint | number, n: number): bigint {
  const s = toBig(seed);
  const N = BigInt(n);
  const a = BigInt("0x9E3779B97F4A7C15");
  const b = BigInt("0xC2B2AE3D27D4EB4F");
  const c = BigInt("0x85EBCA77C2B2AE63");
  const mask = BigInt("0xFFFFFFFFFFFFFFFF");
  return (s * a + N * b + c) & mask;
}

export function rivalReaction(seed: bigint | number, rivalIndex: number): number {
  return 160 + Number(mix(seed, 100 + rivalIndex) % BigInt(280));
}

export type GridCar = {
  index: number; // 0 = player
  reactionMs: number;
  jumped: boolean;
  place: number;
  points: number;
  isPlayer: boolean;
};

export function buildGrid(
  seed: bigint | number,
  playerReactionMs: number,
  jumped: boolean,
): GridCar[] {
  const playerMs = jumped ? JUMP_RANK_MS : playerReactionMs;
  const times: number[] = [playerMs];
  for (let i = 1; i < GRID_SIZE; i++) {
    times.push(rivalReaction(seed, i));
  }
  const cars: GridCar[] = times.map((ms, index) => {
    let better = 0;
    for (let j = 0; j < GRID_SIZE; j++) {
      if (j === index) continue;
      if (times[j]! < ms) better++;
    }
    const place = better + 1;
    return {
      index,
      reactionMs: index === 0 ? (jumped ? 0 : playerReactionMs) : ms,
      jumped: index === 0 && jumped,
      place,
      points: POINTS[place - 1] ?? 0,
      isPlayer: index === 0,
    };
  });
  return cars.sort((a, b) => a.place - b.place || a.index - b.index);
}
