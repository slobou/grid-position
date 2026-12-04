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

export const CONTRACT_ID =
  process.env.NEXT_PUBLIC_CONTRACT_ID || "CDV45AMJ3TPVP6SG5NXXZP22JXKIPQAX3OIKUT67TXQRWBCRRE6LHZ2H";
export const RPC_URL = "https://soroban-testnet.stellar.org";
export const friendbotUrl = (a: string) => `https://friendbot.stellar.org/?addr=${a}`;
export const txUrl = (hash: string) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
export const contractUrl = `https://stellar.expert/explorer/testnet/contract/${CONTRACT_ID}`;

export type RaceStatus = "Active" | "Finished" | "Abandoned";

export type Race = {
  player: string;
  seed: string;
  team: number;
  status: RaceStatus;
  started_ledger: number;
};

export type RaceResult = {
  place: number;
  points: number;
  ticks: number;
  progress: number;
  reaction_ms: number;
  jumped: boolean;
  status: RaceStatus;
};

export type SeasonBoard = {
  points: number;
  wins: number;
  best_place: number;
  races: number;
  last_race_ledger: number;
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
  2: "No active race — short TTL expired or you have not started.",
  3: "This race already finished or was abandoned.",
  4: "Bad input in the race log.",
  5: "Too many ticks (max 5000).",
  6: "Input log is empty (need reaction + ticks).",
  7: "Unknown team.",
  8: "Impossible reaction time (under 0.100 s).",
  9: "Impossible pace — laps need checkpoints and a real lap time.",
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
    status: statusOf(raw.status),
    started_ledger: Number(raw.started_ledger),
  };
}

function mapResult(raw: Record<string, unknown>): RaceResult {
  return {
    place: Number(raw.place),
    points: Number(raw.points),
    ticks: Number(raw.ticks),
    progress: Number(raw.progress),
    reaction_ms: Number(raw.reaction_ms ?? 0),
    jumped: Boolean(raw.jumped),
    status: statusOf(raw.status),
  };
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

export async function startRaceOnChain(who: string, team: number) {
  const r = await send("start_race", [addr(who), nativeToScVal(team, { type: "u32" })], who);
  return { hash: r.hash, race: mapRace(r.value as Record<string, unknown>) };
}

export async function abandonRaceOnChain(who: string) {
  const r = await send("abandon_race", [addr(who)], who);
  return { hash: r.hash, race: mapRace(r.value as Record<string, unknown>) };
}

export async function checkpointOnChain(who: string) {
  const r = await send("checkpoint", [addr(who)], who);
  return { hash: r.hash, race: mapRace(r.value as Record<string, unknown>) };
}

export async function submitRaceOnChain(who: string, inputs: number[]) {
  const vec = xdr.ScVal.scvVec(inputs.map((m) => nativeToScVal(m, { type: "u32" })));
  const r = await send("submit_race", [addr(who), vec], who);
  return { hash: r.hash, result: mapResult(r.value as Record<string, unknown>) };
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
      races: Number(raw.races ?? 0),
      last_race_ledger: Number(raw.last_race_ledger ?? 0),
    };
  } catch {
    return { points: 0, wins: 0, best_place: 99, races: 0, last_race_ledger: 0 };
  }
}

export async function readGlobalWins(who: string): Promise<number> {
  try {
    return Number(await simulate(contract().call("global_wins"), who));
  } catch {
    return 0;
  }
}
