"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import GameCanvas, { type StartInfo } from "@/components/GameCanvas";
import { TEAMS, teamById, rivalTeam, type Team } from "@/lib/teams";
import {
  LAPS,
  progressToLap,
  pointsForPlace,
  speedKmh,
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
  const [heldSteer, setHeldSteer] = useState(1);
  const [heldThrottle, setHeldThrottle] = useState(1);
  const [activeRace, setActiveRace] = useState<Race | null>(null);
  const [startInfo, setStartInfo] = useState<StartInfo | null>(null);
  const [lapTimeMs, setLapTimeMs] = useState(0);

  const team: Team = useMemo(() => teamById(teamId), [teamId]);

  const refreshBoard = useCallback(async (who: string) => {
    const [s, g, race] = await Promise.all([readSeason(who), readGlobalWins(who), readRace(who)]);
    setSeason(s);
    setWins(g);
    setActiveRace(race && race.status === "Active" ? race : null);
  }, []);

  useEffect(() => {
    listenPhase(setStatus);
    return () => listenPhase(null);
  }, []);

  useEffect(() => {
    if (phase !== "racing" || !frame || frame.cars[0].finishedTick) return;
    const id = window.setInterval(() => setLapTimeMs((t) => t + 100), 100);
    return () => clearInterval(id);
  }, [phase, frame?.cars[0].finishedTick]);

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
    setLapTimeMs(0);
    setStatus("Lights… wait for lights out, then Accel.");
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
      setStatus("Race abandoned. Slot free — or wait for short TTL to expire.");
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
    setStatus(`Finished P${f.playerPlace}. Submit to claim points.`);
  }, []);

  const onStartInfo = useCallback((info: StartInfo) => {
    setStartInfo(info);
    setStatus(info.jumped ? "JUMP START — penalty on submit." : `Reacción ${(info.reactionMs / 1000).toFixed(3)} s`);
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
      setStatus(`On-chain P${r.place} · ${r.points} pts`);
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

  const place = frame?.playerPlace ?? "—";
  const lap = frame ? progressToLap(frame.cars[0].s) : 1;
  const spd = frame ? speedKmh(frame.cars[0].spd) : 0;
  const reac =
    startInfo == null ? "—" : startInfo.jumped ? "JUMP" : `${(startInfo.reactionMs / 1000).toFixed(3)}s`;

  return (
    <main className="shell">
      <div className="topbar">
        <div>
          <div className="f1-wordmark">
            <span className="f1-mark">F1</span>
            <span className="f1-sub">GRID POSITION</span>
          </div>
          <p className="tagline">Pixel Formula 1 on Stellar Testnet — lights out and away we go.</p>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {!address ? (
            <button className="btn btn-primary" onClick={onConnect}>Connect</button>
          ) : (
            <>
              <span className="muted" style={{ alignSelf: "center", fontSize: "1rem" }}>
                {address.slice(0, 4)}…{address.slice(-4)}
              </span>
              <button className="btn" onClick={fund} disabled={busy}>Friendbot</button>
              <button className="btn" onClick={onDisconnect}>Disconnect</button>
            </>
          )}
        </div>
      </div>

      <div className="hud-bar">
        <div className="hud-cell"><div className="label">POS</div><div className="value accent">P{place}</div></div>
        <div className="hud-cell"><div className="label">LAP</div><div className="value">{lap}/{LAPS}</div></div>
        <div className="hud-cell"><div className="label">TIME</div><div className="value">{(lapTimeMs / 1000).toFixed(1)}s</div></div>
        <div className="hud-cell"><div className="label">REACT</div><div className="value ok">{reac}</div></div>
        <div className="hud-cell"><div className="label">SPEED</div><div className="value">{spd}</div></div>
        <div className="hud-cell"><div className="label">SEASON</div><div className="value">{season?.points ?? 0}pts</div></div>
      </div>

      <p className="muted" style={{ fontSize: "1rem", margin: "0 0 0.5rem" }}>
        Contract{" "}
        <a href={contractUrl} target="_blank" rel="noreferrer">
          {CONTRACT_ID.slice(0, 8)}…{CONTRACT_ID.slice(-4)}
        </a>
        {season ? ` · wins ${season.wins} · best P${season.best_place < 99 ? season.best_place : "—"} · global ${wins}` : ""}
      </p>

      {error && <p className="err">{error}</p>}
      {status && <p className="ok muted">{status}</p>}

      {phase === "lobby" && activeRace && (
        <section className="panel active-banner" style={{ marginBottom: 12 }}>
          <h2>Active race</h2>
          <p className="muted" style={{ marginTop: 0 }}>
            Resume to keep the seed, or Abandon to free the slot. Finished / abandoned / expired races never block a new start.
          </p>
          <div className="row">
            <button className="btn btn-primary" disabled={busy} onClick={resumeRace}>Resume race</button>
            <button className="btn btn-danger" disabled={busy} onClick={abandonRace}>Abandon race</button>
          </div>
        </section>
      )}

      {phase === "lobby" && (
        <section className="panel">
          <h2>Select team</h2>
          <div className="team-grid">
            {TEAMS.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`team-card ${teamId === t.id ? "selected" : ""}`}
                onClick={() => setTeamId(t.id)}
                disabled={!!activeRace}
              >
                <div className="swatch" style={{ background: `linear-gradient(90deg, ${t.primary}, ${t.secondary})` }} />
                <div className="name">{t.name}</div>
                <div className="short">{t.short}</div>
              </button>
            ))}
          </div>
          <div className="row">
            <p className="muted" style={{ margin: 0, fontSize: "1.05rem" }}>
              Steer + throttle together. Release Accel to coast and slow down.
            </p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button className="btn btn-primary" disabled={!address || busy || !!activeRace} onClick={startRace}>
                Start race
              </button>
              <button
                className="btn"
                disabled={busy || !!activeRace}
                onClick={async () => {
                  try { await unlockAudio(); } catch { /* headless / autoplay */ }
                  enterRace({
                    player: address || "GLOCAL",
                    seed: String(BigInt("0xC0FFEE") ^ BigInt(Date.now())),
                    team: teamId,
                    status: "Active",
                    started_ledger: 0,
                  });
                  setStatus("Practice offline — physics only (not submitted on-chain).");
                }}
              >
                Practice offline
              </button>
            </div>
          </div>
        </section>
      )}

      {(phase === "racing" || phase === "finished" || phase === "submitting") && seed && (
        <section>
          <div className="canvas-frame">
            <GameCanvas
              seed={seed}
              team={team}
              armed={phase === "racing"}
              onFrame={onFrame}
              onFinish={onFinish}
              onStartInfo={onStartInfo}
              heldSteer={heldSteer}
              heldThrottle={heldThrottle}
            />
          </div>
          <div className="mobile-controls">
            <button className="btn" onPointerDown={() => setHeldSteer(0)} onPointerUp={() => setHeldSteer(1)} onPointerLeave={() => setHeldSteer(1)}>◀</button>
            <button className="btn" onPointerDown={() => setHeldThrottle(0)} onPointerUp={() => setHeldThrottle(1)} onPointerLeave={() => setHeldThrottle(1)}>Brake</button>
            <button className="btn" onPointerDown={() => setHeldThrottle(2)} onPointerUp={() => setHeldThrottle(1)} onPointerLeave={() => setHeldThrottle(1)}>Accel</button>
            <button className="btn" onPointerDown={() => setHeldSteer(2)} onPointerUp={() => setHeldSteer(1)} onPointerLeave={() => setHeldSteer(1)}>▶</button>
          </div>
          <div className="row">
            <span className="muted" style={{ fontSize: "1rem" }}>
              Inputs {Math.max(0, log.length - 1)} · {team.short}
            </span>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {phase === "racing" && (
                <>
                  <button className="btn" disabled={busy} onClick={extendTtl}>Extend TTL</button>
                  <button className="btn btn-danger" disabled={busy} onClick={abandonRace}>Abandon</button>
                </>
              )}
              {phase === "finished" && !result && (
                <button className="btn btn-primary" disabled={busy || log.length < 2} onClick={submit}>Submit race</button>
              )}
              {(phase === "finished" || phase === "submitting") && (
                <button className="btn" disabled={busy} onClick={resetLobby}>New race</button>
              )}
            </div>
          </div>

          {(result || frame?.done) && (
            <div className="panel" style={{ marginTop: 12 }}>
              <h2>{result ? `Result — P${result.place}` : `Local — P${frame?.playerPlace}`}</h2>
              <p className="muted" style={{ margin: 0 }}>
                {result
                  ? `${result.points} pts · reacción ${(result.reaction_ms / 1000).toFixed(3)}s${result.jumped ? " · JUMP" : ""}`
                  : `Projected ${pointsForPlace(frame?.playerPlace ?? 10)} pts`}
              </p>
              {lastHash && result && (
                <p className="muted">
                  Tx <a href={txUrl(lastHash)} target="_blank" rel="noreferrer">{lastHash.slice(0, 12)}…</a>
                </p>
              )}
              {frame && (
                <ol className="podium-list">
                  {frame.order.slice(0, 10).map((idx, i) => (
                    <li key={idx} style={{ color: idx === 0 ? team.primary : undefined }}>
                      <span>P{i + 1} {idx === 0 ? team.name : rivalTeam(team.id, idx).name}</span>
                      <span>{idx === 0 ? "YOU" : rivalTeam(team.id, idx).short}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </section>
      )}

      <footer className="muted" style={{ marginTop: "1.5rem", fontSize: "1rem" }}>
        Short TTL on active races · long TTL on season points · Abandon frees a stuck race · educational F1-style arcade
      </footer>
    </main>
  );
}
