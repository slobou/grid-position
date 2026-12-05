import {
  Account,
  BASE_FEE,
  Contract,
  Networks,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import { NETWORK_HINT, signTx } from "./wallet";

/** Race + dual boards. Hardcoded so stale Vercel NEXT_PUBLIC_* cannot pin an old ID. */
export const CONTRACT_ID = "CBYTTAHDZEVL4CX4YEQDDT3EXM3VQPBEKAZH3EG2ROLRL5R7AJA43FTA";
export const RPC_URL = "https://soroban-testnet.stellar.org";
export const friendbotUrl = (a: string) => `https://friendbot.stellar.org/?addr=${a}`;
export const txUrl = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const contractUrl = `https://stellar.expert/explorer/testnet/contract/${CONTRACT_ID}`;
/** Dummy G-address for wallet-free sims — a C… contract id is not a valid Account source. */
const SIM_SOURCE = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";

/** Fixed temporary race window (~10 min at ~5s/ledger). */
export const RACE_TTL_LEDGERS = 120;
export const LEDGER_SECS_HINT = 5;

export type RaceStatus = "Active" | "Finished" | "Abandoned";

export type Race = {
  player: string;
  seed: string;
  team: number;
  track: number;
  status: RaceStatus;
  started_ledger: number;
  expires_at: number;
  started_ts: number;
};

export type RaceResult = {
  place: number;
  points: number;
  reaction_ms: number;
  race_ms: number;
  jumped: boolean;
  status: RaceStatus;
  payout: number;
};

/** 1 XLM in stroops — mirrors contract ENTRY_FEE. */
export const ENTRY_FEE_STROOPS = 10_000_000;
export const NATIVE_XLM_SAC = "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";

export type SeasonBoard = {
  points: number;
  wins: number;
  best_place: number;
  best_reaction_ms: number;
  best_race_ms: number;
  races: number;
  last_race_ledger: number;
};

export type LeaderboardEntry = {
  player: string;
  reaction_ms: number;
  race_ms: number;
  team: number;
  track: number;
  place: number;
  points: number;
  ledger: number;
};

export type StartEntry = {
  player: string;
  reaction_ms: number;
  team: number;
  track: number;
  ledger: number;
};

let onPhase: ((fase: string) => void) | null = null;
export function listenPhase(fn: ((fase: string) => void) | null) {
  onPhase = fn;
}
const phase = (t: string) => onPhase?.(t);

const server = new rpc.Server(RPC_URL);
const contract = () => new Contract(CONTRACT_ID);

const ERRORS: Record<number, string> = {
  1: "You already have an active race — Resume it or Abandon it first.",
  2: "No active race — the on-chain window expired or you have not started.",
  3: "This race already finished or was abandoned.",
  4: "Reaction too slow (max 8.000 s).",
  5: "Unknown team.",
  6: "Impossible reaction time (under 0.100 s).",
  7: "Race time out of bounds (12s–240s).",
  8: "Unknown track.",
  9: "Race window expired on-chain — start a new race.",
  10: "Too fast — wait for the ledger clock to catch your race time.",
  11: "Admin only.",
  12: "Bad fee / pool amount.",
  13: "Place must be between 1 and 10.",
};

function textOf(err: unknown): string {
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object") {
    const o = err as { message?: unknown; error?: unknown };
    if (typeof o.message === "string") return o.message;
    if (o.error) return textOf(o.error);
    try {
      return JSON.stringify(err);
    } catch {
      return "";
    }
  }
  return String(err);
}

function translate(err: unknown): Error {
  const texto = textOf(err);
  if (/InvalidAction|WasmVm/i.test(texto)) return new Error("Network rejected the call. Reload and try again.");
  if (/main ?net|test ?net|network passphrase|wrong network/i.test(texto)) return new Error(NETWORK_HINT);
  const m = texto.match(/Error\(Contract, #(\d+)\)/);
  if (m && ERRORS[Number(m[1])]) return new Error(ERRORS[Number(m[1])]);
  if (/account not found|Account not found|status 404/i.test(texto)) {
    return new Error("Account missing on Testnet. Fund it with Friendbot.");
  }
  if (/User declined|rejected|denied|closed|cancel/i.test(texto)) return new Error("Signature cancelled in wallet.");
  if (!texto || texto === "{}") return new Error("Wallet could not sign. Check Testnet mode.");
  return new Error(texto.length > 180 ? `${texto.slice(0, 180)}…` : texto);
}

const addr = (a: string) => nativeToScVal(a, { type: "address" });

function statusOf(raw: unknown): RaceStatus {
  if (Array.isArray(raw) && typeof raw[0] === "string") return raw[0] as RaceStatus;
  if (typeof raw === "string") return raw as RaceStatus;
  return "Active";
}

function mapRace(raw: Record<string, unknown>): Race {
  return {
    player: String(raw.player),
    seed: String(raw.seed),
    team: Number(raw.team),
    track: Number(raw.track ?? 0),
    status: statusOf(raw.status),
    started_ledger: Number(raw.started_ledger),
    expires_at: Number(raw.expires_at ?? 0),
    started_ts: Number(raw.started_ts ?? 0),
  };
}

function mapResult(raw: Record<string, unknown>): RaceResult {
  return {
    place: Number(raw.place),
    points: Number(raw.points),
    reaction_ms: Number(raw.reaction_ms ?? 0),
    race_ms: Number(raw.race_ms ?? 0),
    jumped: Boolean(raw.jumped),
    status: statusOf(raw.status),
    payout: Number(raw.payout ?? 0),
  };
}

export async function getLatestLedger(): Promise<number> {
  const info = await server.getLatestLedger();
  return info.sequence;
}

/** Countdown helper: ledgers left → mm:ss estimate. */
export function formatWindowLeft(expiresAt: number, latest: number): string {
  const left = Math.max(0, expiresAt - latest);
  const secs = left * LEDGER_SECS_HINT;
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

async function simulate(op: xdr.Operation, source: string) {
  const tx = new TransactionBuilder(new Account(source, "0"), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
  })
    .addOperation(op)
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  if (!("result" in sim) || !sim.result) throw new Error("Empty simulation.");
  return scValToNative(sim.result.retval);
}

async function send(method: string, args: xdr.ScVal[], who: string) {
  try {
    phase("Building transaction…");
    const account = await server.getAccount(who);
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
      .addOperation(contract().call(method, ...args))
      .setTimeout(60)
      .build();
    const prepared = await server.prepareTransaction(tx);
    phase("Confirm in your wallet…");
    const signed = TransactionBuilder.fromXDR(await signTx(prepared.toXDR(), who), Networks.TESTNET);
    phase("Sending to Testnet…");
    const sent = await server.sendTransaction(signed);
    if (sent.status === "ERROR") throw new Error("Network rejected the transaction.");
    phase("Waiting for confirmation…");
    for (let i = 0; i < 30; i++) {
      const r = await server.getTransaction(sent.hash);
      if (r.status === "SUCCESS") {
        return { hash: sent.hash, value: r.returnValue ? scValToNative(r.returnValue) : undefined };
      }
      if (r.status === "FAILED") throw new Error("Transaction failed on-chain.");
      await new Promise((ok) => setTimeout(ok, 1000));
    }
    throw new Error("Confirmation timed out.");
  } catch (err) {
    throw translate(err);
  }
}

export async function startRaceOnChain(who: string, team: number, track: number) {
  const r = await send(
    "start_race",
    [addr(who), nativeToScVal(team, { type: "u32" }), nativeToScVal(track, { type: "u32" })],
    who,
  );
  return { hash: r.hash, race: mapRace(r.value as Record<string, unknown>) };
}

export async function abandonRaceOnChain(who: string) {
  const r = await send("abandon_race", [addr(who)], who);
  return { hash: r.hash, race: mapRace(r.value as Record<string, unknown>) };
}

/** Wait until ledger timestamp covers race_ms (minus 2s slack) before submit. */
export async function waitForRaceClock(startedTs: number, raceMs: number, onTick?: (leftSec: number) => void) {
  const need = Math.max(0, Math.floor(raceMs / 1000) - 2);
  for (let i = 0; i < 90; i++) {
    const now = Math.floor(Date.now() / 1000);
    // Prefer wall clock; ledger catches up soon after.
    const elapsed = Math.max(0, now - startedTs);
    const left = need - elapsed;
    onTick?.(Math.max(0, left));
    if (elapsed >= need) return;
    await new Promise((r) => setTimeout(r, 1000));
  }
}

export async function submitRaceOnChain(
  who: string,
  reactionMs: number,
  raceMs: number,
  place: number,
  startedTs?: number,
) {
  if (startedTs && startedTs > 0) {
    phase("Syncing with ledger clock…");
    await waitForRaceClock(startedTs, raceMs, (left) => {
      if (left > 0) phase(`Waiting ${left}s for on-chain clock…`);
    });
  }
  const r = await send(
    "submit_race",
    [
      addr(who),
      nativeToScVal(reactionMs, { type: "u32" }),
      nativeToScVal(raceMs, { type: "u32" }),
      nativeToScVal(place, { type: "u32" }),
    ],
    who,
  );
  return { hash: r.hash, result: mapResult(r.value as Record<string, unknown>) };
}

/** Real submitted TTL bump (reads/simulations do not persist). */
export async function bumpLeaderboardOnChain(who: string, track: number) {
  const r = await send("bump_leaderboard", [nativeToScVal(track, { type: "u32" })], who);
  return { hash: r.hash };
}

export async function readRace(who: string): Promise<Race | null> {
  try {
    return mapRace((await simulate(contract().call("get_race", addr(who)), who)) as Record<string, unknown>);
  } catch {
    return null;
  }
}

export async function readSeason(who: string): Promise<SeasonBoard> {
  try {
    const raw = (await simulate(contract().call("get_season", addr(who)), who)) as Record<string, unknown>;
    return {
      points: Number(raw.points ?? 0),
      wins: Number(raw.wins ?? 0),
      best_place: Number(raw.best_place ?? 99),
      best_reaction_ms: Number(raw.best_reaction_ms ?? 9999),
      best_race_ms: Number(raw.best_race_ms ?? 240000),
      races: Number(raw.races ?? 0),
      last_race_ledger: Number(raw.last_race_ledger ?? 0),
    };
  } catch {
    return {
      points: 0,
      wins: 0,
      best_place: 99,
      best_reaction_ms: 9999,
      best_race_ms: 240000,
      races: 0,
      last_race_ledger: 0,
    };
  }
}

export async function readGlobalWins(who: string): Promise<number> {
  try {
    return Number(await simulate(contract().call("global_wins"), who));
  } catch {
    return 0;
  }
}

export async function readPool(track = 0, source = SIM_SOURCE): Promise<number> {
  try {
    return Number(await simulate(contract().call("pool", nativeToScVal(track, { type: "u32" })), source));
  } catch (e) {
    console.warn("readPool failed", e);
    return 0;
  }
}

export async function readEntryFee(source = SIM_SOURCE): Promise<number> {
  try {
    return Number(await simulate(contract().call("entry_fee"), source));
  } catch {
    return ENTRY_FEE_STROOPS;
  }
}

export function stroopsToXlm(s: number): string {
  return (s / 10_000_000).toFixed(2);
}

/** No wallet needed — simulate with a dummy G-address (never a C… contract id). */
export async function readLeaderboard(track = 0, source = SIM_SOURCE): Promise<LeaderboardEntry[]> {
  try {
    const raw = (await simulate(
      contract().call("leaderboard", nativeToScVal(track, { type: "u32" })),
      source,
    )) as unknown[];
    if (!Array.isArray(raw)) return [];
    return raw.map((row) => {
      const r = row as Record<string, unknown>;
      return {
        player: String(r.player ?? ""),
        reaction_ms: Number(r.reaction_ms ?? 0),
        race_ms: Number(r.race_ms ?? 0),
        team: Number(r.team ?? 0),
        track: Number(r.track ?? track),
        place: Number(r.place ?? 0),
        points: Number(r.points ?? 0),
        ledger: Number(r.ledger ?? 0),
      };
    });
  } catch (e) {
    console.warn("readLeaderboard failed", track, e);
    return [];
  }
}

export async function readStartsLeaderboard(track = 0, source = SIM_SOURCE): Promise<StartEntry[]> {
  try {
    const raw = (await simulate(
      contract().call("starts_leaderboard", nativeToScVal(track, { type: "u32" })),
      source,
    )) as unknown[];
    if (!Array.isArray(raw)) return [];
    return raw.map((row) => {
      const r = row as Record<string, unknown>;
      return {
        player: String(r.player ?? ""),
        reaction_ms: Number(r.reaction_ms ?? 0),
        team: Number(r.team ?? 0),
        track: Number(r.track ?? track),
        ledger: Number(r.ledger ?? 0),
      };
    });
  } catch (e) {
    console.warn("readStartsLeaderboard failed", track, e);
    return [];
  }
}
