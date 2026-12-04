"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import GameCanvas, { type StartInfo } from "@/components/GameCanvas";
import { TEAMS, teamById, type Team } from "@/lib/teams";
import {
  IN_ACCEL,
  IN_BRAKE,
  IN_LEFT,
  IN_RIGHT,
  LAPS,
  pointsForPlace,
  type RaceFrame,
} from "@/lib/sim";
import {
  CONTRACT_ID,
  abandonRaceOnChain,
  checkpointOnChain,
  contractUrl,
  friendbotUrl,
  listenPhase,
  readGlobalWins,
  readRace,
  readSeason,
  startRaceOnChain,
  submitRaceOnChain,
  txUrl,
  type Race,
  type RaceResult,
  type SeasonBoard,
} from "@/lib/chain";
import { connectWallet, disconnectWallet } from "@/lib/wallet";
import { unlockAudio, playFlag } from "@/lib/sound";

type Phase = "lobby" | "racing" | "finished" | "submitting";

export default function Home() {
  const [address, setAddress] = useState<string | null>(null);
  const [teamId, setTeamId] = useState(0);
  const [phase, setPhase] = useState<Phase>("lobby");
  const [seed, setSeed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [frame, setFrame] = useState<RaceFrame | null>(null);
  const [log, setLog] = useState<number[]>([]);
  const [result, setResult] = useState<RaceResult | null>(null);
  const [season, setSeason] = useState<SeasonBoard | null>(null);
  const [wins, setWins] = useState(0);
  const [lastHash, setLastHash] = useState<string | null>(null);
  const [held, setHeld] = useState<number | null>(null);
  const [activeRace, setActiveRace] = useState<Race | null>(null);
  const [startInfo, setStartInfo] = useState<StartInfo | null>(null);

  const team: Team = useMemo(() => teamById(teamId), [teamId]);

  const refreshBoard = useCallback(async (who: string) => {
    const [s, g, race] = await Promise.all([readSeason(who), readGlobalWins(who), readRace(who)]);
    setSeason(s);
    setWins(g);
    if (race && race.status === "Active") setActiveRace(race);
    else setActiveRace(null);
  }, []);

  useEffect(() => {
    listenPhase(setStatus);
    return () => listenPhase(null);
  }, []);

  async function onConnect() {
    setError("");
    try {
      const a = await connectWallet();
      setAddress(a);
      await refreshBoard(a);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Wallet connect failed");
    }
  }

  async function onDisconnect() {
    await disconnectWallet();
    setAddress(null);
    setSeason(null);
    setActiveRace(null);
  }

  async function fund() {
    if (!address) return;
    setBusy(true);
    setError("");
    try {
      await fetch(friendbotUrl(address));
      setStatus("Friendbot funded your Testnet account.");
    } catch {
      setError("Friendbot request failed.");
    } finally {
      setBusy(false);
    }
  }

  function enterRace(race: Race) {
    setSeed(race.seed);
    setTeamId(race.team);
    setPhase("racing");
    setResult(null);
    setLog([]);
    setFrame(null);
    setStartInfo(null);
    setStatus("Lights sequence… wait for lights out, then launch.");
  }

  async function startRace() {
    if (!address) return;
    setBusy(true);
    setError("");
    try {
      await unlockAudio();
      const { hash, race } = await startRaceOnChain(address, teamId);
      setLastHash(hash);
      setActiveRace(race);
      enterRace(race);
    } catch (e) {
      setError(e instanceof Error ? e.message : "start_race failed");
      if (address) await refreshBoard(address);
    } finally {
      setBusy(false);
    }
  }

  function resumeRace() {
    if (!activeRace) return;
    void unlockAudio();
    enterRace(activeRace);
  }

  async function abandonRace() {
    if (!address) return;
    setBusy(true);
    setError("");
    try {
      const { hash } = await abandonRaceOnChain(address);
      setLastHash(hash);
      setActiveRace(null);
      setPhase("lobby");
      setSeed(null);
      setStatus("Race abandoned. Active slot freed — you can start a new one. (Active races also expire via short TTL.)");
    } catch (e) {
      setError(e instanceof Error ? e.message : "abandon_race failed");
    } finally {
      setBusy(false);
    }
  }

  const onFrame = useCallback((f: RaceFrame, inputs: number[]) => {
    setFrame(f);
    setLog(inputs);
  }, []);

  const onFinish = useCallback((f: RaceFrame, inputs: number[]) => {
    setFrame(f);
    setLog(inputs);
    setPhase("finished");
    playFlag();
    setStatus(`Finished P${f.playerPlace}. Submit the replay to claim points.`);
  }, []);

  const onStartInfo = useCallback((info: StartInfo) => {
    setStartInfo(info);
    setStatus(
      info.jumped
        ? "Jump start! Penalty applied on-chain when you submit."
        : `Reacción ${(info.reactionMs / 1000).toFixed(3)} s — race on.`,
    );
  }, []);

  async function extendTtl() {
    if (!address) return;
    setBusy(true);
    try {
      const { hash } = await checkpointOnChain(address);
      setLastHash(hash);
      setStatus("Active race TTL extended.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "checkpoint failed");
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (!address || log.length < 2) return;
    setBusy(true);
    setPhase("submitting");
    setError("");
    try {
      const { hash, result: r } = await submitRaceOnChain(address, log);
      setLastHash(hash);
      setResult(r);
      setActiveRace(null);
      await refreshBoard(address);
      setStatus(
        `On-chain: P${r.place} · ${r.points} pts · reacción ${(r.reaction_ms / 1000).toFixed(3)}s` +
          (r.jumped ? " · JUMP START" : ""),
      );
      setPhase("finished");
    } catch (e) {
      setError(e instanceof Error ? e.message : "submit_race failed");
      setPhase("finished");
    } finally {
      setBusy(false);
    }
  }

  function resetLobby() {
    setPhase("lobby");
    setSeed(null);
    setFrame(null);
    setLog([]);
    setResult(null);
    setStartInfo(null);
    setStatus("");
    if (address) void refreshBoard(address);
  }

  return (
    <main className="shell">
      <motion.header initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4 }}>
        <div className="f1-wordmark" aria-label="F1">
          <span className="f1-mark">F1</span>
          <span className="f1-sub">GRID POSITION</span>
        </div>
        <p className="tagline">
          Classic top-down Formula 1 — pick a team, wait for the lights, race a winding circuit, finish on place points.
        </p>
      </motion.header>

      <div className="hud-row">
        <div className="muted" style={{ fontSize: "0.85rem" }}>
          Contract{" "}
          <a href={contractUrl} target="_blank" rel="noreferrer">
            {CONTRACT_ID.slice(0, 8)}…{CONTRACT_ID.slice(-4)}
          </a>
          {season && (
            <>
              {" "}
              · Season {season.points} pts · {season.wins} wins · best P
              {season.best_place < 99 ? season.best_place : "—"} · global wins {wins}
            </>
          )}
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {!address ? (
            <button className="btn btn-primary" onClick={onConnect}>
              Connect wallet
            </button>
          ) : (
            <>
              <span className="muted" style={{ alignSelf: "center", fontSize: "0.85rem" }}>
                {address.slice(0, 4)}…{address.slice(-4)}
              </span>
              <button className="btn" onClick={fund} disabled={busy}>
                Friendbot
              </button>
              <button className="btn" onClick={onDisconnect}>
                Disconnect
              </button>
            </>
          )}
        </div>
      </div>

      {error && <p className="err">{error}</p>}
      {status && <p className="ok muted">{status}</p>}
      {lastHash && (
        <p className="muted">
          Tx{" "}
          <a href={txUrl(lastHash)} target="_blank" rel="noreferrer">
            {lastHash.slice(0, 10)}…
          </a>
        </p>
      )}

      {phase === "lobby" && activeRace && (
        <section className="panel active-banner" style={{ marginTop: 12 }}>
          <h2 className="display" style={{ margin: "0 0 0.4rem", fontSize: "1.25rem" }}>
            Active race on-chain
          </h2>
          <p className="muted" style={{ margin: "0 0 0.75rem" }}>
            Seed locked with short temporary TTL. Resume to keep racing, or Abandon to free the slot (finished /
            abandoned / expired races never block a new start).
          </p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn-primary" disabled={busy} onClick={resumeRace}>
              Resume race
            </button>
            <button className="btn btn-danger" disabled={busy} onClick={abandonRace}>
              Abandon race
            </button>
          </div>
        </section>
      )}

      {phase === "lobby" && (
        <section className="panel" style={{ marginTop: 12 }}>
          <h2 className="display" style={{ margin: "0 0 0.75rem", fontSize: "1.4rem" }}>
            Choose team
          </h2>
          <div className="team-grid">
            {TEAMS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`team-card ${teamId === t.id ? "selected" : ""}`}
                onClick={() => setTeamId(t.id)}
                disabled={!!activeRace}
              >
                <div
                  className="swatch"
                  style={{ background: `linear-gradient(90deg, ${t.primary}, ${t.secondary})` }}
                />
                <div className="display" style={{ fontSize: "1.05rem" }}>
                  {t.name}
                </div>
                <div className="muted" style={{ fontSize: "0.8rem" }}>
                  {t.short}
                </div>
              </button>
            ))}
          </div>
          <div className="hud-row" style={{ marginTop: "1rem" }}>
            <p className="muted" style={{ margin: 0 }}>
              {LAPS} laps · 10-car grid · start lights · WASD / arrows
            </p>
            <button className="btn btn-primary" disabled={!address || busy || !!activeRace} onClick={startRace}>
              Start race
            </button>
          </div>
        </section>
      )}

      {(phase === "racing" || phase === "finished" || phase === "submitting") && seed && (
        <section style={{ marginTop: 12 }}>
          <GameCanvas
            seed={seed}
            team={team}
            armed={phase === "racing"}
            onFrame={onFrame}
            onFinish={onFinish}
            onStartInfo={onStartInfo}
            heldInput={held}
          />
          <div className="mobile-controls">
            <button
              className="btn"
              onPointerDown={() => setHeld(IN_LEFT)}
              onPointerUp={() => setHeld(null)}
              onPointerLeave={() => setHeld(null)}
            >
              ◀ Steer
            </button>
            <button
              className="btn"
              onPointerDown={() => setHeld(IN_BRAKE)}
              onPointerUp={() => setHeld(null)}
              onPointerLeave={() => setHeld(null)}
            >
              Brake
            </button>
            <button
              className="btn"
              onPointerDown={() => setHeld(IN_ACCEL)}
              onPointerUp={() => setHeld(null)}
              onPointerLeave={() => setHeld(null)}
            >
              Accel
            </button>
            <button
              className="btn"
              onPointerDown={() => setHeld(IN_RIGHT)}
              onPointerUp={() => setHeld(null)}
              onPointerLeave={() => setHeld(null)}
            >
              Steer ▶
            </button>
          </div>

          <div className="hud-row">
            <div className="muted">
              {startInfo && (
                <>
                  {startInfo.jumped ? "Jump start" : `Reacción ${(startInfo.reactionMs / 1000).toFixed(3)} s`}
                  {" · "}
                </>
              )}
              {frame ? (
                <>
                  Live P{frame.playerPlace} · inputs {Math.max(0, log.length - 1)}
                </>
              ) : (
                "On the grid…"
              )}
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {phase === "racing" && (
                <>
                  <button className="btn" disabled={busy} onClick={extendTtl}>
                    Extend TTL
                  </button>
                  <button className="btn btn-danger" disabled={busy} onClick={abandonRace}>
                    Abandon
                  </button>
                </>
              )}
              {phase === "finished" && !result && (
                <button className="btn btn-primary" disabled={busy || log.length < 2} onClick={submit}>
                  Submit race
                </button>
              )}
              {(phase === "finished" || phase === "submitting") && (
                <button className="btn" disabled={busy} onClick={resetLobby}>
                  New race
                </button>
              )}
            </div>
          </div>

          {(result || frame?.done) && (
            <div className="panel podium">
              <h2 className="display" style={{ margin: 0, fontSize: "1.35rem" }}>
                {result ? `Official — P${result.place}` : `Local finish — P${frame?.playerPlace}`}
              </h2>
              <p className="muted" style={{ margin: 0 }}>
                {result
                  ? `${result.points} pts · reacción ${(result.reaction_ms / 1000).toFixed(3)}s${result.jumped ? " · jump penalty" : ""}`
                  : `Projected ${pointsForPlace(frame?.playerPlace ?? 10)} pts — submit to lock`}
              </p>
            </div>
          )}
        </section>
      )}

      <footer className="muted" style={{ marginTop: "2rem", fontSize: "0.85rem" }}>
        Active race = short temporary TTL (expires alone). Season points = long persistent TTL. Abandon frees a stuck
        active race. Educational F1-style build for Oppia Pura Vida Arcade.
      </footer>
    </main>
  );
}
