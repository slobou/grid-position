"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useMotionValue, useSpring } from "motion/react";
import LightsRace, { type LightsPhase } from "../components/LightsRace";
import { RaceDrive, type RaceFinish } from "../components/RaceDrive";
import {
  abandonRaceOnChain,
  contractUrl,
  listenPhase,
  readGlobalWins,
  readLeaderboard,
  readRace,
  readSeason,
  readStartsLeaderboard,
  startRaceOnChain,
  submitRaceOnChain,
  txUrl,
  type LeaderboardEntry,
  type RaceResult,
  type SeasonBoard,
  type StartEntry,
} from "../lib/chain";
import { buildRaceGrid } from "../lib/rank";
import { TEAMS, rivalTeam, teamById } from "../lib/teams";
import { connectWallet, disconnectWallet } from "../lib/wallet";
import { pixelCarDataUrl } from "../lib/pixelCars";
import {
  isMuted,
  loadMutePreference,
  playJump,
  playLaunch,
  playLightOn,
  playLightsOut,
  setMuted,
  unlockAudio,
} from "../lib/sound";

type Mode = "lobby" | "lights" | "racing" | "results";

type LocalBest = { bestMs: number; bestPlace: number; bestRaceMs: number; races: number; points: number };

function loadLocalBest(): LocalBest {
  try {
    const raw = localStorage.getItem("f1-local-best");
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalBest>;
      return {
        bestMs: parsed.bestMs ?? 9999,
        bestPlace: parsed.bestPlace ?? 99,
        bestRaceMs: parsed.bestRaceMs ?? 999999,
        races: parsed.races ?? 0,
        points: parsed.points ?? 0,
      };
    }
  } catch {
    /* ignore */
  }
  return { bestMs: 9999, bestPlace: 99, bestRaceMs: 999999, races: 0, points: 0 };
}

function saveLocalBest(b: LocalBest) {
  try {
    localStorage.setItem("f1-local-best", JSON.stringify(b));
  } catch {
    /* ignore */
  }
}

function CarMini({ teamId }: { teamId: number }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    setSrc(pixelCarDataUrl(teamById(teamId), 2));
  }, [teamId]);
  if (!src) return <div className="team-car" aria-hidden />;
  return <img className="team-car" src={src} alt="" width={96} height={36} />;
}

function gapLabel(ms: number, leaderMs: number, place: number, jumped: boolean): string {
  if (jumped) return "JUMP START";
  if (place === 1) return "LEADER";
  const gap = Math.max(0, ms - leaderMs);
  if (gap >= 1000) return `+${(gap / 1000).toFixed(2)}s`;
  return `+${gap} ms`;
}

function shortAddr(a: string): string {
  if (!a || a.length < 8) return a || "—";
  return `${a.slice(0, 1)}…${a.slice(-4)}`;
}

function CountUp({ value }: { value: number }) {
  const mv = useMotionValue(0);
  const spring = useSpring(mv, { stiffness: 90, damping: 18 });
  const [display, setDisplay] = useState(0);
  useEffect(() => {
    mv.set(0);
    mv.set(value);
  }, [mv, value]);
  useEffect(() => spring.on("change", (v) => setDisplay(Math.round(v))), [spring]);
  return <span>{display}</span>;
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
  const [muted, setMutedUi] = useState(true);
  const [localBest, setLocalBest] = useState<LocalBest>({
    bestMs: 9999,
    bestPlace: 99,
    bestRaceMs: 999999,
    races: 0,
    points: 0,
  });
  const [board, setBoard] = useState<LeaderboardEntry[]>([]);
  const [startsBoard, setStartsBoard] = useState<StartEntry[]>([]);
  const [boardLoading, setBoardLoading] = useState(true);

  const [litCount, setLitCount] = useState(0);
  const [lightsOut, setLightsOut] = useState(false);
  const [reactionMs, setReactionMs] = useState<number | null>(null);
  const [jumped, setJumped] = useState(false);
  const [raceMs, setRaceMs] = useState<number | null>(null);
  const [raceProgress, setRaceProgress] = useState(0);
  const [flash, setFlash] = useState(0);
  const [result, setResult] = useState<RaceResult | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [submitHash, setSubmitHash] = useState<string | null>(null);

  const lightsOutAt = useRef<number | null>(null);
  const [clockStart, setClockStart] = useState<number | null>(null);
  const launched = useRef(false);
  const timers = useRef<number[]>([]);
  const prevLit = useRef(0);

  const refreshBoard = useCallback(async () => {
    setBoardLoading(true);
    try {
      const [races, starts] = await Promise.all([readLeaderboard(), readStartsLeaderboard()]);
      setBoard(races);
      setStartsBoard(starts);
    } finally {
      setBoardLoading(false);
    }
  }, []);

  useEffect(() => {
    listenPhase(setStatus);
    setMutedUi(loadMutePreference());
    setLocalBest(loadLocalBest());
    void refreshBoard();
    return () => listenPhase(null);
  }, [refreshBoard]);

  useEffect(() => {
    if (litCount > prevLit.current) playLightOn();
    prevLit.current = litCount;
  }, [litCount]);

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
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

  const toggleMute = async () => {
    await unlockAudio();
    const next = !isMuted();
    setMuted(next);
    setMutedUi(next);
  };

  const connect = async () => {
    setError("");
    try {
      await unlockAudio();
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
    setClockStart(null);
    prevLit.current = 0;
    setLitCount(0);
    setLightsOut(false);
    setReactionMs(null);
    setJumped(false);
    setRaceMs(null);
    setRaceProgress(0);
    setFlash(0);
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
      const t0 = performance.now();
      lightsOutAt.current = t0;
      setClockStart(t0);
      playLightsOut();
      setFlash(1);
      const fade = window.setInterval(() => {
        setFlash((f) => {
          const n = f - 0.08;
          if (n <= 0) {
            window.clearInterval(fade);
            return 0;
          }
          return n;
        });
      }, 30);
      timers.current.push(fade as unknown as number);
    }, delay + hold);
    timers.current.push(out);
  }, []);

  const beginRace = async (asPractice: boolean) => {
    setError("");
    setBusy(true);
    try {
      await unlockAudio();
      if (asPractice || !address) {
        setPractice(true);
        setSeed(BigInt(Math.floor(Math.random() * 1e15)) ^ BigInt(Date.now()));
        setTxHash(null);
        setStatus("Practice race armed.");
        startLightsSequence();
        return;
      }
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

  const recordLocal = (
    place: number,
    ms: number,
    raceTime: number,
    points: number,
    wasJump: boolean,
  ) => {
    setLocalBest((prev) => {
      const next: LocalBest = {
        races: prev.races + 1,
        points: prev.points + points,
        bestPlace: Math.min(prev.bestPlace, place),
        bestMs: wasJump ? prev.bestMs : Math.min(prev.bestMs, ms || 9999),
        bestRaceMs: wasJump ? prev.bestRaceMs : Math.min(prev.bestRaceMs, raceTime || 999999),
      };
      saveLocalBest(next);
      return next;
    });
  };

  const completeDrive = useCallback(
    async (finish: RaceFinish) => {
      const wasJump = jumped;
      const react = wasJump ? 0 : (reactionMs ?? 0);
      setRaceMs(finish.raceMs);
      setRaceProgress(1);
      setBusy(true);
      let final: RaceResult = {
        place: finish.place,
        points: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1][finish.place - 1] ?? 0,
        reaction_ms: react,
        race_ms: finish.raceMs,
        jumped: wasJump,
        status: "Finished",
      };
      const grid = buildRaceGrid(seed, react, finish.raceMs, wasJump);
      const me = grid.find((c) => c.isPlayer);
      if (me) {
        final = {
          ...final,
          place: me.place,
          points: me.points,
          race_ms: me.raceMs,
        };
      }
      if (!practice && address) {
        try {
          setStatus("Submitting race…");
          const { hash, result: onChain } = await submitRaceOnChain(address, react, finish.raceMs);
          final = onChain;
          setSubmitHash(hash);
          setActiveOnChain(false);
          await refreshSeason(address);
        } catch (e) {
          setError(e instanceof Error ? e.message : "Submit failed.");
        }
      }
      recordLocal(final.place, final.reaction_ms, final.race_ms, final.points, wasJump);
      setResult(final);
      setMode("results");
      setStatus(
        wasJump
          ? "Jump start — lock + time penalty."
          : `Reaction ${react} ms · race ${(final.race_ms / 1000).toFixed(2)}s`,
      );
      if (!wasJump) void refreshBoard();
      setBusy(false);
    },
    [address, jumped, practice, reactionMs, refreshBoard, refreshSeason, seed],
  );

  const onLaunch = useCallback(() => {
    if (mode !== "lights" || launched.current) return;
    if (!lightsOut) {
      launched.current = true;
      clearTimers();
      setJumped(true);
      setReactionMs(0);
      setLightsOut(true);
      setLitCount(0);
      playJump();
      setMode("racing");
      setStatus("Jump start — drive with a lock penalty.");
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
    playLaunch();
    setMode("racing");
    setStatus(`Lights out · ${ms} ms — drive 3 laps.`);
  }, [lightsOut, mode]);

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
    if (raceMs === null && mode !== "results") return [];
    if (reactionMs === null && !jumped) return [];
    return buildRaceGrid(seed, reactionMs ?? 0, raceMs ?? result?.race_ms ?? 0, jumped);
  }, [seed, reactionMs, raceMs, jumped, mode, result]);

  const leaderMs = useMemo(() => {
    if (!tower.length) return 0;
    return Math.min(...tower.map((c) => c.raceMs));
  }, [tower]);

  const team = teamById(teamId);

  return (
    <main className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-kicker">Pura Vida Arcade · Stellar Testnet</span>
          <h1>F1 Lights Out</h1>
          <p>Pick your team, nail the lights-out launch, then race three laps on a top-down pixel circuit — reaction boosts the getaway; jumps cost you.</p>
        </div>
        <div className="wallet-row">
          <button
            className="btn ghost slim"
            type="button"
            onClick={() => void toggleMute()}
            aria-pressed={muted}
            aria-label={muted ? "Unmute sound" : "Mute sound"}
          >
            {muted ? "Sound off" : "Sound on"}
          </button>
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
        </div>
      </header>

      <AnimatePresence mode="wait">
        {mode === "lobby" && (
          <motion.section
            key="lobby"
            className="panel"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
          >
            <h2 className="section-title">Select team</h2>
            <div className="team-grid" role="listbox" aria-label="F1 teams">
              {TEAMS.map((t, i) => (
                <button
                  key={t.id}
                  type="button"
                  role="option"
                  aria-selected={teamId === t.id}
                  className={`team-card${teamId === t.id ? " selected" : ""}`}
                  style={{ ["--team" as string]: t.primary, ["--i" as string]: i }}
                  onClick={() => setTeamId(t.id)}
                >
                  <div className="name">{t.name}</div>
                  <div className="code">{t.short}</div>
                  <CarMini teamId={t.id} />
                </button>
              ))}
            </div>
            <div className="actions">
              <button
                className="btn"
                type="button"
                disabled={busy}
                onClick={() => void beginRace(!!address ? false : true)}
              >
                Start race
              </button>
              <button className="btn ghost" type="button" onClick={() => void beginRace(true)} disabled={busy}>
                Practice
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
            <p className={`status-line${error ? " error" : ""}`} role="status">
              {error || status || `Selected ${team.name}.${address ? "" : " Start race runs Practice without a wallet."}`}
            </p>
            <div className="meta-grid">
              <div className="stat">
                <div className="label">Best react</div>
                <div className="value">{localBest.bestMs < 9999 ? `${localBest.bestMs} ms` : "—"}</div>
              </div>
              <div className="stat">
                <div className="label">Best race</div>
                <div className="value">
                  {localBest.bestRaceMs < 999999 ? `${(localBest.bestRaceMs / 1000).toFixed(1)}s` : "—"}
                </div>
              </div>
              <div className="stat">
                <div className="label">Local races</div>
                <div className="value">{localBest.races}</div>
              </div>
              <div className="stat">
                <div className="label">Local pts</div>
                <div className="value">{localBest.points}</div>
              </div>
              {season && address ? (
                <>
                  <div className="stat">
                    <div className="label">Season pts</div>
                    <div className="value">{season.points}</div>
                  </div>
                  <div className="stat">
                    <div className="label">On-chain best</div>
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
                </>
              ) : null}
            </div>

            <h2 className="section-title" style={{ marginTop: 22 }}>
              Fastest Starts
            </h2>
            <div className="tower board-tower" role="table" aria-label="Global fastest starts leaderboard">
              <div className="tower-head board-head" role="row">
                <span>Pos</span>
                <span>Driver</span>
                <span>React</span>
                <span>Team</span>
              </div>
              {boardLoading && (
                <div className="tower-row" style={{ ["--i" as string]: 0 }}>
                  <span className="driver-meta" style={{ gridColumn: "1 / -1" }}>
                    Loading board…
                  </span>
                </div>
              )}
              {!boardLoading && startsBoard.length === 0 && (
                <div className="tower-row empty-board" style={{ ["--i" as string]: 0 }}>
                  <span style={{ gridColumn: "1 / -1", color: "var(--muted)" }}>
                    No valid starts on-chain yet — be the first lights-out hero.
                  </span>
                </div>
              )}
              {!boardLoading &&
                startsBoard.map((e, i) => {
                  const t = teamById(e.team);
                  const you = !!address && e.player === address;
                  return (
                    <div
                      key={`start-${e.player}-${e.reaction_ms}`}
                      className={`tower-row board-row${you ? " you" : ""}`}
                      style={{ ["--i" as string]: i }}
                      role="row"
                    >
                      <span className="pos-badge" style={{ ["--team" as string]: t.primary }}>
                        {i + 1}
                      </span>
                      <span className="driver">
                        <span className="bar" style={{ ["--team" as string]: t.primary }} />
                        <span className="driver-meta">
                          <span className="code">{you ? "YOU" : shortAddr(e.player)}</span>
                          <span className="team-name">{t.name}</span>
                        </span>
                      </span>
                      <span className="react-time">{(e.reaction_ms / 1000).toFixed(3)}</span>
                      <span>{t.short}</span>
                    </div>
                  );
                })}
            </div>

            <h2 className="section-title" style={{ marginTop: 22 }}>
              Fastest Races
            </h2>
            <div className="tower board-tower" role="table" aria-label="Global fastest races leaderboard">
              <div className="tower-head board-head" role="row">
                <span>Pos</span>
                <span>Driver</span>
                <span>Race</span>
                <span>Pts</span>
              </div>
              {boardLoading && (
                <div className="tower-row" style={{ ["--i" as string]: 0 }}>
                  <span className="driver-meta" style={{ gridColumn: "1 / -1" }}>
                    Loading board…
                  </span>
                </div>
              )}
              {!boardLoading && board.length === 0 && (
                <div className="tower-row empty-board" style={{ ["--i" as string]: 0 }}>
                  <span style={{ gridColumn: "1 / -1", color: "var(--muted)" }}>
                    No valid races on-chain yet — lights out, then drive.
                  </span>
                </div>
              )}
              {!boardLoading &&
                board.map((e, i) => {
                  const t = teamById(e.team);
                  const you = !!address && e.player === address;
                  return (
                    <div
                      key={`race-${e.player}-${e.race_ms}`}
                      className={`tower-row board-row${you ? " you" : ""}`}
                      style={{ ["--i" as string]: i }}
                      role="row"
                    >
                      <span className="pos-badge" style={{ ["--team" as string]: t.primary }}>
                        {i + 1}
                      </span>
                      <span className="driver">
                        <span className="bar" style={{ ["--team" as string]: t.primary }} />
                        <span className="driver-meta">
                          <span className="code">{you ? "YOU" : shortAddr(e.player)}</span>
                          <span className="team-name">{t.name}</span>
                        </span>
                      </span>
                      <span className="react-time">{(e.race_ms / 1000).toFixed(2)}s</span>
                      <span>{e.points}</span>
                    </div>
                  );
                })}
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {mode === "lights" && (
        <section className="stage">
          <LightsRace
            seed={seed}
            teamId={teamId}
            phase={lightsPhase}
            litCount={litCount}
            lightsOut={lightsOut}
            reactionMs={reactionMs}
            jumped={jumped}
            raceProgress={0}
            flash={flash}
            clockStart={clockStart}
            onLaunch={onLaunch}
          />
          <p className={`status-line${error ? " error" : ""}`} role="status">
            {error || status || "Space / tap after lights out — then drive."}
          </p>
        </section>
      )}

      {mode === "racing" && (
        <section className="stage panel" style={{ marginTop: 8 }}>
          <RaceDrive
            teamId={teamId}
            seed={String(seed)}
            reactionMs={reactionMs ?? 0}
            jumped={jumped}
            onFinish={(f) => void completeDrive(f)}
          />
          <p className={`status-line${error ? " error" : ""}`} role="status">
            {error || status}
          </p>
        </section>
      )}

      {mode === "results" && result && (
        <motion.section
          className="panel"
          style={{ marginTop: 18 }}
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
        >
          <div className="banner">
            {result.jumped
              ? "Jump start — penalty applied"
              : (
                <>
                  P{result.place} · {result.reaction_ms} ms · {(result.race_ms / 1000).toFixed(2)}s · +
                  <CountUp value={result.points} /> pts
                </>
              )}
          </div>
          <h2 className="section-title" style={{ marginTop: 16 }}>
            Timing tower
          </h2>
          <div className="tower" role="table" aria-label="Race results">
            <div className="tower-head" role="row">
              <span>Pos</span>
              <span>Driver</span>
              <span>Race</span>
              <span>Gap</span>
              <span>Pts</span>
            </div>
            {tower.map((c, i) => {
              const t = c.isPlayer ? team : rivalTeam(teamId, c.index);
              return (
                <div
                  key={c.index}
                  className={`tower-row${c.isPlayer ? " you" : ""}`}
                  style={{ ["--i" as string]: i }}
                  role="row"
                >
                  <span className="pos-badge" style={{ ["--team" as string]: t.primary }}>
                    {c.place}
                  </span>
                  <span className="driver">
                    <span className="bar" style={{ ["--team" as string]: t.primary }} />
                    <span className="driver-meta">
                      <span className="code">{c.isPlayer ? "YOU" : t.short}</span>
                      <span className="team-name">{t.name}</span>
                    </span>
                  </span>
                  <span className={c.jumped ? "jump-tag" : undefined}>
                    {c.jumped ? "JUMP+" : `${(c.raceMs / 1000).toFixed(2)}s`}
                  </span>
                  <span className={c.jumped ? "jump-tag" : undefined}>
                    {gapLabel(c.raceMs, leaderMs, c.place, c.jumped)}
                  </span>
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
        </motion.section>
      )}

      <footer className="footer">
        <span>
          Contract <a href={contractUrl}>{contractUrl.split("/").pop()}</a> · Oppia Pura Vida Arcade
        </span>
        <span className="sr-only">Use Space or tap the track to launch after lights out.</span>
      </footer>
    </main>
  );
}
