"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import LightsRace, { type LightsPhase } from "../components/LightsRace";
import {
  abandonRaceOnChain,
  contractUrl,
  listenPhase,
  readGlobalWins,
  readRace,
  readSeason,
  startRaceOnChain,
  submitReactionOnChain,
  txUrl,
  type RaceResult,
  type SeasonBoard,
} from "../lib/chain";
import { buildGrid } from "../lib/rank";
import { TEAMS, rivalTeam, teamById } from "../lib/teams";
import { connectWallet, disconnectWallet } from "../lib/wallet";

type Mode = "lobby" | "lights" | "racing" | "results";

function CarMini({ primary, secondary, accent }: { primary: string; secondary: string; accent: string }) {
  return (
    <svg className="team-car" viewBox="0 0 86 28" aria-hidden>
      <rect x="8" y="4" width="58" height="20" rx="4" fill={primary} />
      <rect x="66" y="10" width="14" height="8" fill={primary} />
      <rect x="70" y="2" width="4" height="24" fill={secondary} />
      <rect x="4" y="2" width="4" height="24" fill={secondary} />
      <rect x="2" y="0" width="8" height="3" fill={accent} />
      <rect x="2" y="25" width="8" height="3" fill={accent} />
      <ellipse cx="42" cy="14" rx="8" ry="6" fill="#0a0a0a" />
      <path d="M34 14 Q42 6 50 14" stroke="#ccc" strokeWidth="1.5" fill="none" />
      <rect x="12" y="2" width="10" height="5" fill="#111" />
      <rect x="12" y="21" width="10" height="5" fill="#111" />
      <rect x="48" y="2" width="10" height="5" fill="#111" />
      <rect x="48" y="21" width="10" height="5" fill="#111" />
    </svg>
  );
}

export default function Home() {
  const [address, setAddress] = useState<string | null>(null);
  const [practice, setPractice] = useState(false);
  const [teamId, setTeamId] = useState(0);
  const [mode, setMode] = useState<Mode>("lobby");
  const [seed, setSeed] = useState<bigint>(BigInt(0));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [season, setSeason] = useState<SeasonBoard | null>(null);
  const [wins, setWins] = useState(0);
  const [activeOnChain, setActiveOnChain] = useState(false);

  const [litCount, setLitCount] = useState(0);
  const [lightsOut, setLightsOut] = useState(false);
  const [reactionMs, setReactionMs] = useState<number | null>(null);
  const [jumped, setJumped] = useState(false);
  const [raceProgress, setRaceProgress] = useState(0);
  const [result, setResult] = useState<RaceResult | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [submitHash, setSubmitHash] = useState<string | null>(null);

  const lightsOutAt = useRef<number | null>(null);
  const launched = useRef(false);
  const timers = useRef<number[]>([]);
  const raceRaf = useRef<number>(0);

  useEffect(() => {
    listenPhase(setStatus);
    return () => listenPhase(null);
  }, []);

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    if (raceRaf.current) cancelAnimationFrame(raceRaf.current);
  };

  const refreshSeason = useCallback(async (who: string) => {
    const [s, g] = await Promise.all([readSeason(who), readGlobalWins(who)]);
    setSeason(s);
    setWins(g);
  }, []);

  useEffect(() => {
    if (!address) return;
    void (async () => {
      await refreshSeason(address);
      const race = await readRace(address);
      setActiveOnChain(!!race && race.status === "Active");
    })();
  }, [address, refreshSeason]);

  const connect = async () => {
    setError("");
    try {
      const a = await connectWallet();
      setAddress(a);
      setPractice(false);
      setStatus("Wallet connected.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not connect wallet.");
    }
  };

  const disconnect = async () => {
    try {
      await disconnectWallet();
    } catch {
      /* ignore */
    }
    setAddress(null);
    setPractice(false);
    setSeason(null);
    setActiveOnChain(false);
  };

  const startLightsSequence = useCallback(() => {
    clearTimers();
    launched.current = false;
    lightsOutAt.current = null;
    setLitCount(0);
    setLightsOut(false);
    setReactionMs(null);
    setJumped(false);
    setRaceProgress(0);
    setResult(null);
    setSubmitHash(null);
    setMode("lights");

    let delay = 700;
    for (let i = 1; i <= 5; i++) {
      const t = window.setTimeout(() => setLitCount(i), delay);
      timers.current.push(t);
      delay += 700;
    }
    const hold = 400 + Math.floor(Math.random() * 1600);
    const out = window.setTimeout(() => {
      setLightsOut(true);
      setLitCount(0);
      lightsOutAt.current = performance.now();
    }, delay + hold);
    timers.current.push(out);
  }, []);

  const beginRace = async (asPractice: boolean) => {
    setError("");
    setBusy(true);
    try {
      if (asPractice) {
        setPractice(true);
        setAddress(null);
        setSeed(BigInt(Math.floor(Math.random() * 1e15)) ^ BigInt(Date.now()));
        setTxHash(null);
        setStatus("Practice race armed.");
        startLightsSequence();
        return;
      }
      if (!address) throw new Error("Connect a Testnet wallet first.");
      const { hash, race } = await startRaceOnChain(address, teamId);
      setSeed(BigInt(race.seed));
      setTxHash(hash);
      setActiveOnChain(true);
      setPractice(false);
      setStatus("Race started on-chain.");
      startLightsSequence();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Start failed.");
    } finally {
      setBusy(false);
    }
  };

  const resumeActive = async () => {
    if (!address) return;
    setBusy(true);
    setError("");
    try {
      const race = await readRace(address);
      if (!race || race.status !== "Active") {
        setActiveOnChain(false);
        throw new Error("No active race to resume.");
      }
      setTeamId(race.team);
      setSeed(BigInt(race.seed));
      setPractice(false);
      startLightsSequence();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Resume failed.");
    } finally {
      setBusy(false);
    }
  };

  const abandon = async () => {
    if (!address) return;
    setBusy(true);
    setError("");
    try {
      await abandonRaceOnChain(address);
      setActiveOnChain(false);
      setMode("lobby");
      clearTimers();
      setStatus("Race abandoned.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Abandon failed.");
    } finally {
      setBusy(false);
    }
  };

  const finishRaceAnim = useCallback(
    async (ms: number, wasJump: boolean) => {
      setMode("racing");
      const start = performance.now();
      const duration = 3800;
      const tick = (now: number) => {
        const t = Math.min(1, (now - start) / duration);
        setRaceProgress(t);
        if (t < 1) {
          raceRaf.current = requestAnimationFrame(tick);
        } else {
          void (async () => {
            let final: RaceResult = {
              place: buildGrid(seed, ms, wasJump).find((c) => c.isPlayer)?.place ?? 10,
              points: buildGrid(seed, ms, wasJump).find((c) => c.isPlayer)?.points ?? 1,
              reaction_ms: wasJump ? 0 : ms,
              jumped: wasJump,
              status: "Finished",
            };
            if (!practice && address) {
              try {
                setStatus("Submitting reaction…");
                const { hash, result: onChain } = await submitReactionOnChain(address, wasJump ? 0 : ms);
                final = onChain;
                setSubmitHash(hash);
                setActiveOnChain(false);
                await refreshSeason(address);
              } catch (e) {
                setError(e instanceof Error ? e.message : "Submit failed.");
              }
            }
            setResult(final);
            setMode("results");
            setStatus(wasJump ? "Jump start." : `Reaction ${ms} ms.`);
          })();
        }
      };
      raceRaf.current = requestAnimationFrame(tick);
    },
    [address, practice, refreshSeason, seed],
  );

  const onLaunch = useCallback(() => {
    if (mode !== "lights" || launched.current) return;
    if (!lightsOut) {
      // jump start
      launched.current = true;
      clearTimers();
      setJumped(true);
      setReactionMs(0);
      setLightsOut(true);
      setLitCount(0);
      void finishRaceAnim(0, true);
      return;
    }
    const t0 = lightsOutAt.current ?? performance.now();
    const ms = Math.max(0, Math.round(performance.now() - t0));
    if (ms > 0 && ms < 100) {
      setError("Impossible reaction (<100 ms) — try again.");
      return;
    }
    launched.current = true;
    setReactionMs(ms);
    setJumped(false);
    void finishRaceAnim(ms, false);
  }, [finishRaceAnim, lightsOut, mode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === "Space" || e.key === " ") {
        e.preventDefault();
        onLaunch();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onLaunch]);

  useEffect(() => () => clearTimers(), []);

  const lightsPhase: LightsPhase =
    mode === "lights" ? "lights" : mode === "racing" ? "racing" : mode === "results" ? "done" : "armed";

  const tower = useMemo(() => {
    if (reactionMs === null && !jumped) return [];
    return buildGrid(seed, reactionMs ?? 0, jumped);
  }, [seed, reactionMs, jumped]);

  const team = teamById(teamId);

  return (
    <main className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-kicker">Pura Vida Arcade · Stellar Testnet</span>
          <h1>F1 Lights Out</h1>
          <p>Pick your team, watch the five red lights, launch on lights-out — reaction time ranks the drag to the line.</p>
        </div>
        <div className="wallet-row">
          {address ? (
            <>
              <span className="addr">{address.slice(0, 4)}…{address.slice(-4)}</span>
              <button className="btn ghost slim" type="button" onClick={() => void disconnect()}>
                Disconnect
              </button>
            </>
          ) : (
            <button className="btn" type="button" onClick={() => void connect()} disabled={busy}>
              Connect wallet
            </button>
          )}
          <button className="btn ghost slim" type="button" onClick={() => void beginRace(true)} disabled={busy}>
            Practice
          </button>
        </div>
      </header>

      {mode === "lobby" && (
        <section className="panel">
          <h2 className="section-title">Select team</h2>
          <div className="team-grid">
            {TEAMS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`team-card${teamId === t.id ? " selected" : ""}`}
                style={{ ["--team" as string]: t.primary }}
                onClick={() => setTeamId(t.id)}
              >
                <div className="name">{t.name}</div>
                <div className="code">{t.short}</div>
                <CarMini primary={t.primary} secondary={t.secondary} accent={t.accent} />
              </button>
            ))}
          </div>
          <div className="actions">
            <button className="btn" type="button" disabled={busy || !address} onClick={() => void beginRace(false)}>
              Start race
            </button>
            {activeOnChain && (
              <>
                <button className="btn ghost" type="button" disabled={busy} onClick={() => void resumeActive()}>
                  Resume
                </button>
                <button className="btn ghost" type="button" disabled={busy} onClick={() => void abandon()}>
                  Abandon
                </button>
              </>
            )}
          </div>
          <p className={`status-line${error ? " error" : ""}`}>{error || status || `Selected ${team.name}.`}</p>
          {season && address && (
            <div className="meta-grid">
              <div className="stat">
                <div className="label">Season pts</div>
                <div className="value">{season.points}</div>
              </div>
              <div className="stat">
                <div className="label">Best react</div>
                <div className="value">
                  {season.best_reaction_ms < 9999 ? `${season.best_reaction_ms} ms` : "—"}
                </div>
              </div>
              <div className="stat">
                <div className="label">Wins</div>
                <div className="value">{season.wins}</div>
              </div>
              <div className="stat">
                <div className="label">Global wins</div>
                <div className="value">{wins}</div>
              </div>
            </div>
          )}
        </section>
      )}

      {(mode === "lights" || mode === "racing" || mode === "results") && (
        <section className="stage">
          <LightsRace
            seed={seed}
            teamId={teamId}
            phase={lightsPhase}
            litCount={litCount}
            lightsOut={lightsOut}
            reactionMs={reactionMs}
            jumped={jumped}
            raceProgress={raceProgress}
            onLaunch={onLaunch}
          />
          <p className={`status-line${error ? " error" : ""}`}>{error || status}</p>
        </section>
      )}

      {mode === "results" && result && (
        <section className="panel" style={{ marginTop: 18 }}>
          <div className="banner">
            {result.jumped
              ? "Jump start — last on the road"
              : `P${result.place} · ${result.reaction_ms} ms · +${result.points} pts`}
          </div>
          <h2 className="section-title" style={{ marginTop: 16 }}>
            Timing tower
          </h2>
          <div className="tower">
            <div className="tower-head">
              <span>Pos</span>
              <span>Driver</span>
              <span>React</span>
              <span>Pts</span>
            </div>
            {tower.map((c) => {
              const t = c.isPlayer ? team : rivalTeam(teamId, c.index);
              return (
                <div key={c.index} className={`tower-row${c.isPlayer ? " you" : ""}`}>
                  <span className="pos">{c.place}</span>
                  <span className="driver">
                    <span className="bar" style={{ ["--team" as string]: t.primary }} />
                    {c.isPlayer ? "YOU" : t.short}
                  </span>
                  <span>{c.jumped ? "JUMP" : `${c.reactionMs} ms`}</span>
                  <span>{c.points}</span>
                </div>
              );
            })}
          </div>
          <div className="actions">
            <button
              className="btn"
              type="button"
              onClick={() => {
                clearTimers();
                setMode("lobby");
                setStatus("");
                setError("");
              }}
            >
              Back to garage
            </button>
            {(submitHash || txHash) && (
              <a href={txUrl(submitHash || txHash!)} target="_blank" rel="noreferrer">
                View tx
              </a>
            )}
          </div>
        </section>
      )}

      <footer className="footer">
        Contract <a href={contractUrl}>{contractUrl.split("/").pop()}</a> · Oppia Pura Vida Arcade
      </footer>
    </main>
  );
}
