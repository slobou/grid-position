"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { motion } from "motion/react";
import GameCanvas from "@/components/GameCanvas";
import { TEAMS, teamById, type Team } from "@/lib/teams";
import {
  IN_ACCEL,
  IN_BRAKE,
  IN_COAST,
  IN_LEFT,
  IN_RIGHT,
  LAPS,
  pointsForPlace,
  type RaceFrame,
} from "@/lib/sim";
import {
  CONTRACT_ID,
  checkpointOnChain,
  contractUrl,
  friendbotUrl,
  listenPhase,
  readGlobalWins,
  readSeason,
  startRaceOnChain,
  submitRaceOnChain,
  txUrl,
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

  const team: Team = useMemo(() => teamById(teamId), [teamId]);

  const refreshBoard = useCallback(async (who: string) => {
    const [s, g] = await Promise.all([readSeason(who), readGlobalWins(who)]);
    setSeason(s);
    setWins(g);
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

  async function startRace() {
    if (!address) return;
    setBusy(true);
    setError("");
    setResult(null);
    setLog([]);
    setFrame(null);
    try {
      await unlockAudio();
      const { hash, race } = await startRaceOnChain(address, teamId);
      setLastHash(hash);
      setSeed(race.seed);
      setPhase("racing");
      setStatus("Race seeded on-chain. Drive!");
    } catch (e) {
      setError(e instanceof Error ? e.message : "start_race failed");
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
    setStatus(`You finished P${f.playerPlace}. Submit the replay to claim points.`);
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
    if (!address || log.length === 0) return;
    setBusy(true);
    setPhase("submitting");
    setError("");
    try {
      const { hash, result: r } = await submitRaceOnChain(address, log);
      setLastHash(hash);
      setResult(r);
      await refreshBoard(address);
      setStatus(`On-chain result: P${r.place} · ${r.points} pts`);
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
    setStatus("");
  }

  return (
    <main className="shell">
      <motion.header initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45 }}>
        <p className="muted" style={{ marginBottom: 4 }}>
          Pura Vida Arcade · Stellar Testnet
        </p>
        <h1 className="brand">Grid Position</h1>
        <p className="tagline">
          Pick your scuderia, race a full grid on a top-down circuit, and your finishing place is the score — just like
          real Formula racing.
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

      {phase === "lobby" && (
        <section className="panel" style={{ marginTop: 12 }}>
          <h2 className="display" style={{ margin: "0 0 0.75rem", fontSize: "1.4rem" }}>
            Choose scuderia
          </h2>
          <div className="team-grid">
            {TEAMS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`team-card ${teamId === t.id ? "selected" : ""}`}
                onClick={() => setTeamId(t.id)}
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
              {LAPS} laps · 10-car grid · WASD / arrows · mobile buttons below the track
            </p>
            <button className="btn btn-primary" disabled={!address || busy} onClick={startRace}>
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
            running={phase === "racing"}
            onFrame={onFrame}
            onFinish={onFinish}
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
              {frame ? (
                <>
                  Live P{frame.playerPlace} · lap {Math.min(LAPS, Math.floor(frame.cars[0].progress / 80) + 1)}/{LAPS} ·
                  inputs {log.length}
                </>
              ) : (
                "Warming tires…"
              )}
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {phase === "racing" && (
                <button className="btn" disabled={busy} onClick={extendTtl}>
                  Extend TTL
                </button>
              )}
              {phase === "finished" && !result && (
                <button className="btn btn-primary" disabled={busy || log.length === 0} onClick={submit}>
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
                {result ? `Official result — P${result.place}` : `Local finish — P${frame?.playerPlace}`}
              </h2>
              <p className="muted" style={{ margin: 0 }}>
                {result
                  ? `${result.points} championship points · ${result.ticks} ticks · progress ${result.progress}`
                  : `Projected ${pointsForPlace(frame?.playerPlace ?? 10)} pts — submit to lock on-chain`}
              </p>
              {frame && (
                <ol style={{ margin: "0.5rem 0 0", paddingLeft: "1.2rem" }} className="muted">
                  {frame.order.slice(0, 10).map((idx, i) => (
                    <li key={idx} style={{ color: idx === 0 ? team.primary : undefined }}>
                      P{i + 1} {idx === 0 ? team.name : `Rival ${idx}`}
                      {idx === 0 ? " (you)" : ""}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </section>
      )}

      <footer className="muted" style={{ marginTop: "2rem", fontSize: "0.85rem" }}>
        Active race uses short temporary TTL. Season points use long persistent TTL. Client drives; contract replays the
        input log. No trademarked Formula 1 teams — scuderias are original.
      </footer>
      {/* silence unused */}
      {false && IN_COAST}
    </main>
  );
}

