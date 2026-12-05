"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion, useMotionValue, useSpring } from "motion/react";
import { RaceDrive, type ClassRow, type RaceFinish } from "../components/RaceDrive";
import {
  abandonRaceOnChain,
  contractUrl,
  ENTRY_FEE_STROOPS,
  formatWindowLeft,
  getLatestLedger,
  listenPhase,
  readGlobalWins,
  readLeaderboard,
  readPool,
  readRace,
  readSeason,
  readStartsLeaderboard,
  startRaceOnChain,
  stroopsToXlm,
  submitRaceOnChain,
  txUrl,
  type LeaderboardEntry,
  type RaceResult,
  type SeasonBoard,
  type StartEntry,
} from "../lib/chain";
import { JUMP_RACE_PENALTY_MS, towerFromSimField } from "../lib/rank";
import { TEAMS, rivalTeam, teamById } from "../lib/teams";
import { TRACKS, trackById } from "../lib/tracks";
import { connectWallet, disconnectWallet } from "../lib/wallet";
import { pixelCarDataUrl } from "../lib/pixelCars";
import { isMuted, loadMutePreference, setMuted, unlockAudio } from "../lib/sound";

type Mode = "lobby" | "racing" | "results";

type LocalBest = { bestMs: number; bestPlace: number; bestRaceMs: number; races: number; points: number };

/** SSR-safe empty board — never read localStorage during the initial render. */
const EMPTY_LOCAL_BEST: LocalBest = {
  bestMs: 9999,
  bestPlace: 99,
  bestRaceMs: 999999,
  races: 0,
  points: 0,
};

function loadLocalBest(): LocalBest {
  if (typeof window === "undefined") return EMPTY_LOCAL_BEST;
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
  return { ...EMPTY_LOCAL_BEST };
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

function gapLabel(
  ms: number,
  leaderMs: number,
  place: number,
  jumped: boolean,
  dnf?: boolean,
): string {
  if (dnf) return "DNF";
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
  const [trackId, setTrackId] = useState(0);
  const [mode, setMode] = useState<Mode>("lobby");
  const [seed, setSeed] = useState<bigint>(BigInt(0));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [season, setSeason] = useState<SeasonBoard | null>(null);
  const [wins, setWins] = useState(0);
  const [activeOnChain, setActiveOnChain] = useState(false);
  const [muted, setMutedUi] = useState(true); // default muted; preference loads post-mount
  const [localBest, setLocalBest] = useState<LocalBest>(EMPTY_LOCAL_BEST);
  const [board, setBoard] = useState<LeaderboardEntry[]>([]);
  const [startsBoard, setStartsBoard] = useState<StartEntry[]>([]);
  const [boardLoading, setBoardLoading] = useState(true);
  const [result, setResult] = useState<RaceResult | null>(null);
  const [txHash, setTxHash] = useState<string | null>(null);
  const [submitHash, setSubmitHash] = useState<string | null>(null);
  const [jumped, setJumped] = useState(false);
  const [reactionMs, setReactionMs] = useState<number | null>(null);
  const [raceMs, setRaceMs] = useState<number | null>(null);
  const [expiresAt, setExpiresAt] = useState(0);
  const [startedTs, setStartedTs] = useState(0);
  const [windowLeft, setWindowLeft] = useState<string | null>(null);
  const [windowExpired, setWindowExpired] = useState(false);
  const [poolStroops, setPoolStroops] = useState(0);
  const [simPlace, setSimPlace] = useState<number | null>(null);
  const [simField, setSimField] = useState<ClassRow[]>([]);

  const refreshBoard = useCallback(async () => {
    setBoardLoading(true);
    try {
      const [races, starts, pool] = await Promise.all([
        readLeaderboard(trackId),
        readStartsLeaderboard(trackId),
        readPool(trackId),
      ]);
      setBoard(races);
      setStartsBoard(starts);
      setPoolStroops(pool);
    } finally {
      setBoardLoading(false);
    }
  }, [trackId]);

  useEffect(() => {
    listenPhase(setStatus);
    setMutedUi(loadMutePreference());
    setLocalBest(loadLocalBest());
    return () => listenPhase(null);
  }, []);

  useEffect(() => {
    void refreshBoard();
  }, [refreshBoard]);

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

  const beginRace = async (asPractice: boolean) => {
    setError("");
    setBusy(true);
    setResult(null);
    setSubmitHash(null);
    setReactionMs(null);
    setRaceMs(null);
    setJumped(false);
    setSimPlace(null);
    setSimField([]);
    try {
      await unlockAudio();
      if (asPractice || !address) {
        setPractice(true);
        setSeed(BigInt(Math.floor(Math.random() * 1e15)) ^ BigInt(Date.now()));
        setTxHash(null);
        setExpiresAt(0);
        setStartedTs(0);
        setWindowLeft(null);
        setWindowExpired(false);
        setStatus("Practice — grid on circuit.");
        setMode("racing");
        return;
      }
      const { hash, race } = await startRaceOnChain(address, teamId, trackId);
      setSeed(BigInt(race.seed));
      setTrackId(race.track ?? trackId);
      setTxHash(hash);
      setExpiresAt(race.expires_at);
      setStartedTs(race.started_ts);
      setWindowExpired(false);
      setActiveOnChain(true);
      setPractice(false);
      setStatus("Race started — finish before the on-chain window ends.");
      setMode("racing");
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
      setTrackId(race.track ?? 0);
      setSeed(BigInt(race.seed));
      setExpiresAt(race.expires_at);
      setStartedTs(race.started_ts);
      setWindowExpired(false);
      setPractice(false);
      setMode("racing");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Resume failed.");
    } finally {
      setBusy(false);
    }
  };

  // On-chain race window countdown (~5s/ledger estimate).
  useEffect(() => {
    if (mode !== "racing" || practice || !expiresAt) {
      setWindowLeft(null);
      return;
    }
    let alive = true;
    const tick = async () => {
      try {
        const latest = await getLatestLedger();
        if (!alive) return;
        const left = expiresAt - latest;
        setWindowLeft(formatWindowLeft(expiresAt, latest));
        if (left <= 0) {
          setWindowExpired(true);
          setStatus("On-chain race window expired — cannot submit. Abandon or start again.");
        }
      } catch {
        /* ignore transient RPC */
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 4000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [mode, practice, expiresAt]);

  const abandon = async () => {
    if (!address) return;
    setBusy(true);
    setError("");
    try {
      await abandonRaceOnChain(address);
      setActiveOnChain(false);
      setMode("lobby");
      setStatus("Race abandoned.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Abandon failed.");
    } finally {
      setBusy(false);
    }
  };

  const completeDrive = useCallback(
    async (finish: RaceFinish) => {
      const wasJump = finish.jumped;
      const react = finish.reactionMs;
      setJumped(wasJump);
      setReactionMs(react);
      setRaceMs(finish.raceMs);
      setSimPlace(finish.place);
      setSimField(finish.field);
      setBusy(true);

      if (finish.dnf) {
        if (!practice && address) {
          try {
            setStatus("Retiring — abandoning on-chain race…");
            await abandonRaceOnChain(address);
            setActiveOnChain(false);
          } catch (e) {
            setError(e instanceof Error ? e.message : "Abandon failed.");
          }
        }
        // Abandon only — no submit_race, no board time, no points/prize.
        setResult({
          place: finish.place,
          points: 0,
          reaction_ms: react,
          race_ms: 0,
          jumped: wasJump,
          status: "Finished",
          payout: 0,
        });
        setLocalBest((prev) => {
          const next = { ...prev, races: prev.races + 1 };
          saveLocalBest(next);
          return next;
        });
        setMode("results");
        setStatus("Retired — DNF.");
        setBusy(false);
        return;
      }

      // Place + race_ms come from the live sim field. Contract stores that place
      // (bounds-checked) and pays from it — same honesty model as race_ms.
      const place = Math.max(1, Math.min(10, finish.place));
      let final: RaceResult = {
        place,
        points: [25, 18, 15, 12, 10, 8, 6, 4, 2, 1][place - 1] ?? 0,
        reaction_ms: react,
        race_ms: wasJump
          ? Math.min(240_000, finish.raceMs + JUMP_RACE_PENALTY_MS)
          : finish.raceMs,
        jumped: wasJump,
        status: "Finished",
        payout: 0,
      };
      if (!practice && address) {
        try {
          if (windowExpired) {
            throw new Error("Race window expired on-chain — cannot submit.");
          }
          setStatus("Submitting race…");
          const { hash, result: onChain } = await submitRaceOnChain(
            address,
            react,
            finish.raceMs,
            place,
            startedTs,
          );
          final = onChain;
          setSubmitHash(hash);
          setActiveOnChain(false);
          await refreshSeason(address);
        } catch (e) {
          setError(e instanceof Error ? e.message : "Submit failed.");
        }
      }
      setLocalBest((prev) => {
        const next: LocalBest = {
          races: prev.races + 1,
          points: prev.points + final.points,
          bestPlace: Math.min(prev.bestPlace, final.place),
          bestMs: wasJump ? prev.bestMs : Math.min(prev.bestMs, final.reaction_ms || 9999),
          bestRaceMs: wasJump ? prev.bestRaceMs : Math.min(prev.bestRaceMs, final.race_ms || 999999),
        };
        saveLocalBest(next);
        return next;
      });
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
    [address, practice, refreshBoard, refreshSeason, startedTs, windowExpired],
  );

  const tower = useMemo(() => {
    if (mode !== "results" || !simField.length) return [];
    return towerFromSimField(simField, reactionMs ?? 0, jumped);
  }, [simField, reactionMs, jumped, mode]);

  const leaderMs = useMemo(() => {
    if (!tower.length) return 0;
    const timed = tower.filter((c) => !c.dnf && c.raceMs > 0);
    if (!timed.length) return 0;
    return Math.min(...timed.map((c) => c.raceMs));
  }, [tower]);

  const team = teamById(teamId);
  const track = trackById(trackId);

  return (
    <main className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand-kicker">Pura Vida Arcade · Stellar Testnet</span>
          <h1>F1 Lights Out</h1>
          <p>
            Pick team and circuit, line up on the grid, nail lights-out, then race three laps —
            reaction boosts the getaway; jumps cost you.
          </p>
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

            <h2 className="section-title" style={{ marginTop: 22 }}>
              Select circuit
            </h2>
            <div className="team-grid" role="listbox" aria-label="Circuits">
              {TRACKS.map((tr, i) => (
                <button
                  key={tr.id}
                  type="button"
                  role="option"
                  aria-selected={trackId === tr.id}
                  className={`team-card${trackId === tr.id ? " selected" : ""}`}
                  style={{ ["--team" as string]: "#e10600", ["--i" as string]: i }}
                  onClick={() => setTrackId(tr.id)}
                >
                  <div className="name">{tr.name}</div>
                  <div className="code">{tr.short}</div>
                  <div className="team-name" style={{ marginTop: 8, fontSize: 12, color: "var(--muted)" }}>
                    {tr.blurb}
                  </div>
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
                {address ? `Start · ${stroopsToXlm(ENTRY_FEE_STROOPS)} XLM` : "Start race"}
              </button>
              <button className="btn ghost" type="button" onClick={() => void beginRace(true)} disabled={busy}>
                Practice (free)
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
              {error ||
                status ||
                `Selected ${team.name} · ${track.name} · pool ${stroopsToXlm(poolStroops)} XLM.${address ? " On-chain start takes 1 XLM entry." : " Start runs Practice without a wallet."}`}
            </p>
            <div className="meta-grid">
              <div className="stat">
                <div className="label">Track pool</div>
                <div className="value">{stroopsToXlm(poolStroops)} XLM</div>
              </div>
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
              Fastest Starts · {track.short}
            </h2>
            <div className="tower board-tower" role="table" aria-label="Fastest starts for selected track">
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
                    No valid starts on {track.name} yet — boards are per circuit; try another track.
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
              Fastest Races · {track.short}
            </h2>
            <div className="tower board-tower" role="table" aria-label="Fastest races for selected track">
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
                    No valid races on {track.name} yet — boards are per circuit; try another track.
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

      {mode === "racing" && (
        <section className="stage panel" style={{ marginTop: 8 }}>
          {!practice && expiresAt > 0 && (
            <div
              className="banner"
              style={{
                marginBottom: 10,
                background: windowExpired ? "var(--red)" : undefined,
              }}
              role="status"
              aria-live="polite"
            >
              {windowExpired
                ? "ON-CHAIN WINDOW EXPIRED — cannot submit"
                : `On-chain window · ${windowLeft ?? "…"} left (~${expiresAt} ledger)`}
            </div>
          )}
          <RaceDrive
            teamId={teamId}
            trackId={trackId}
            seed={String(seed)}
            onFinish={(f) => void completeDrive(f)}
            onStatus={setStatus}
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
            {result.points === 0 && status.includes("DNF") ? (
              "DNF — retired"
            ) : result.jumped ? (
              "Jump start — penalty applied"
            ) : (
              <>
                P{result.place} · {result.reaction_ms} ms · {(result.race_ms / 1000).toFixed(2)}s · +
                <CountUp value={result.points} /> pts · {track.short}
              </>
            )}
          </div>
          <h2 className="section-title" style={{ marginTop: 16 }}>
            Timing tower
          </h2>
          <p className="status-line" style={{ marginBottom: 10 }}>
            {status.includes("DNF") ? (
              <>
                DNF — classified last, no race time, no points or prize. On-chain race was
                abandoned (nothing written to the boards).
              </>
            ) : (
              <>
                Classification matches the live sim (actual finish times, or projected if a car
                had not finished when you did)
                {raceMs != null ? ` — your clock ${(raceMs / 1000).toFixed(2)}s` : ""}
                {jumped ? ` + ${JUMP_RACE_PENALTY_MS / 1000}s jump penalty` : ""}
                {simPlace != null ? ` · P${simPlace}` : ""}
                . Submitted place and payouts follow this tower
                {result && result.payout > 0 ? ` · payout ${stroopsToXlm(result.payout)} XLM` : ""}
                .
              </>
            )}
          </p>
          <div className="tower" role="table" aria-label="Race results">
            <div className="tower-head" role="row">
              <span>Pos</span>
              <span>Driver</span>
              <span>Race</span>
              <span>Gap</span>
              <span>Pts</span>
            </div>
            {tower.map((c, i) => {
              const t = c.isPlayer
                ? team
                : c.team != null
                  ? teamById(c.team)
                  : rivalTeam(teamId, c.index);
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
                  <span className={c.dnf || c.jumped ? "jump-tag" : undefined}>
                    {c.dnf ? "DNF" : c.jumped ? "JUMP+" : `${(c.raceMs / 1000).toFixed(2)}s`}
                  </span>
                  <span className={c.dnf || c.jumped ? "jump-tag" : undefined}>
                    {gapLabel(c.raceMs, leaderMs, c.place, c.jumped, c.dnf)}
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
      </footer>
    </main>
  );
}
