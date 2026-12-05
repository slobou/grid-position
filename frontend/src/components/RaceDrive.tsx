"use client";

import { useEffect, useRef, useState } from "react";
import { pixelCarDataUrl } from "@/lib/pixelCars";
import { teamById } from "@/lib/teams";
import {
  LAPS,
  MAX_RACE_MS,
  MIN_RACE_MS,
  TRACK_HALF_W,
  TRACK_LENGTH,
  TRACK_POINTS,
  VIEW_H,
  VIEW_W,
  mixSeed,
  worldFromProgress,
} from "@/lib/track";

type Keys = { up: boolean; down: boolean; left: boolean; right: boolean };

export type RaceFinish = {
  raceMs: number;
  place: number;
  lap: number;
  offTrackMs: number;
};

type Props = {
  teamId: number;
  seed: string;
  reactionMs: number;
  jumped: boolean;
  onFinish: (result: RaceFinish) => void;
};

type CarState = {
  progress: number;
  lateral: number;
  speed: number;
  team: number;
  ai: boolean;
  finished: boolean;
  finishMs: number;
};

const MAX_SPEED = 95;
const ACCEL = 70;
const BRAKE = 110;
const DRAG = 18;
const STEER = 55;
const OFF_DRAG = 48;
const JUMP_LOCK_MS = 900;
const LAUNCH_BOOST_MS = 1200;

function pathD(pts: typeof TRACK_POINTS): string {
  const closed = [...pts, pts[0]!];
  return closed.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" ") + " Z";
}

function CarSprite({ teamId }: { teamId: number }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    setSrc(pixelCarDataUrl(teamById(teamId), 2));
  }, [teamId]);
  if (!src) return null;
  return <img src={src} alt="" width={32} height={12} style={{ imageRendering: "pixelated" }} />;
}

export function RaceDrive({ teamId, seed, reactionMs, jumped, onFinish }: Props) {
  const seedBig = BigInt(seed);
  const keys = useRef<Keys>({ up: false, down: false, left: false, right: false });
  const cars = useRef<CarState[]>([]);
  const startedAt = useRef(0);
  const raf = useRef(0);
  const finishedRef = useRef(false);
  const offTrackMs = useRef(0);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;
  const [, setFrame] = useState(0);
  const [hud, setHud] = useState({
    lap: 1,
    speed: 0,
    place: 1,
    elapsed: 0,
    locked: jumped,
  });

  useEffect(() => {
    const rivals = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter((t) => t !== teamId).slice(0, 4);
    const launch = jumped ? -0.002 : Math.max(0, (400 - reactionMs) / 120_000);
    cars.current = [
      {
        progress: launch,
        lateral: -10,
        speed: 0,
        team: teamId,
        ai: false,
        finished: false,
        finishMs: 0,
      },
      ...rivals.map((t, i) => ({
        progress: 0,
        lateral: -6 + i * 5,
        speed: 0,
        team: t,
        ai: true,
        finished: false,
        finishMs: 0,
      })),
    ];
    startedAt.current = performance.now();
    finishedRef.current = false;
    offTrackMs.current = 0;
    keys.current = { up: false, down: false, left: false, right: false };

    const down = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === "w" || k === "arrowup") {
        keys.current.up = true;
        e.preventDefault();
      }
      if (k === "s" || k === "arrowdown") {
        keys.current.down = true;
        e.preventDefault();
      }
      if (k === "a" || k === "arrowleft") {
        keys.current.left = true;
        e.preventDefault();
      }
      if (k === "d" || k === "arrowright") {
        keys.current.right = true;
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (k === "w" || k === "arrowup") keys.current.up = false;
      if (k === "s" || k === "arrowdown") keys.current.down = false;
      if (k === "a" || k === "arrowleft") keys.current.left = false;
      if (k === "d" || k === "arrowright") keys.current.right = false;
    };
    window.addEventListener("keydown", down, { passive: false });
    window.addEventListener("keyup", up);

    let last = performance.now();
    let hudTick = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const elapsed = now - startedAt.current;
      const lockLeft = jumped ? Math.max(0, JUMP_LOCK_MS - elapsed) : 0;
      const launchBoost = !jumped && elapsed < LAUNCH_BOOST_MS;
      const list = cars.current;

      for (let i = 0; i < list.length; i++) {
        const c = list[i]!;
        if (c.finished) continue;

        if (c.ai) {
          const target = 52 + mixSeed(seedBig, 90 + i) * 28;
          const steerBias = Math.sin(elapsed / 700 + i) * 4;
          const err = steerBias - c.lateral;
          c.lateral += Math.max(-STEER, Math.min(STEER, err * 2)) * dt;
          if (c.speed < target) c.speed += ACCEL * 0.55 * dt;
          else c.speed -= DRAG * dt;
          c.speed = Math.max(20, Math.min(MAX_SPEED * 0.92, c.speed));
        } else if (lockLeft > 0) {
          c.speed = Math.max(0, c.speed - BRAKE * dt);
        } else {
          if (keys.current.up) c.speed += ACCEL * (launchBoost ? 1.35 : 1) * dt;
          if (keys.current.down) c.speed -= BRAKE * dt;
          if (keys.current.left) c.lateral -= STEER * dt;
          if (keys.current.right) c.lateral += STEER * dt;
          c.speed -= DRAG * dt;
        }

        const half = TRACK_HALF_W - 6;
        const off = Math.abs(c.lateral) > half;
        if (off) {
          c.speed -= OFF_DRAG * dt;
          c.lateral = Math.sign(c.lateral) * Math.min(Math.abs(c.lateral), half + 8);
          if (!c.ai) offTrackMs.current += dt * 1000;
        } else {
          c.lateral *= 1 - 0.4 * dt;
        }
        c.speed = Math.max(0, Math.min(MAX_SPEED, c.speed));
        c.progress += (c.speed * dt) / TRACK_LENGTH;

        if (c.progress >= LAPS) {
          c.progress = LAPS;
          c.finished = true;
          c.finishMs = Math.floor(elapsed);
          c.speed = 0;
        }
      }

      const player = list[0]!;
      const order = [...list].sort((a, b) => {
        if (a.finished && b.finished) return a.finishMs - b.finishMs;
        if (a.finished) return -1;
        if (b.finished) return 1;
        return b.progress - a.progress;
      });
      const place = order.findIndex((c) => !c.ai) + 1;

      hudTick += dt;
      if (hudTick > 0.08) {
        hudTick = 0;
        setHud({
          lap: Math.min(LAPS, Math.floor(player.progress) + 1),
          speed: Math.round(player.speed),
          place,
          elapsed: Math.floor(elapsed),
          locked: lockLeft > 0,
        });
        setFrame((n) => n + 1);
      }

      if (player.finished && !finishedRef.current) {
        finishedRef.current = true;
        // Contract applies jump penalty — submit raw finish time clamped to bounds.
        const raceMs = Math.max(MIN_RACE_MS, Math.min(MAX_RACE_MS, player.finishMs));
        onFinishRef.current({
          raceMs,
          place,
          lap: LAPS,
          offTrackMs: Math.floor(offTrackMs.current),
        });
        return;
      }

      if (elapsed > MAX_RACE_MS && !finishedRef.current) {
        finishedRef.current = true;
        onFinishRef.current({
          raceMs: MAX_RACE_MS,
          place,
          lap: Math.min(LAPS, Math.floor(player.progress) + 1),
          offTrackMs: Math.floor(offTrackMs.current),
        });
        return;
      }

      raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf.current);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, [jumped, reactionMs, seed, seedBig, teamId]);

  return (
    <div className="race-stage">
      <div className="race-hud">
        <div className="stat">
          <div className="label">Lap</div>
          <div className="value">
            {hud.lap}/{LAPS}
          </div>
        </div>
        <div className="stat">
          <div className="label">Pos</div>
          <div className="value">P{hud.place}</div>
        </div>
        <div className="stat">
          <div className="label">Speed</div>
          <div className="value">{hud.speed}</div>
        </div>
        <div className="stat">
          <div className="label">Time</div>
          <div className="value">{(hud.elapsed / 1000).toFixed(1)}s</div>
        </div>
      </div>
      {hud.locked ? (
        <p className="controls-hint" style={{ color: "var(--f1-red)" }}>
          Jump-start lock — wait for controls
        </p>
      ) : (
        <p className="controls-hint">WASD / arrows — hold racing line · {LAPS} laps</p>
      )}

      <svg
        className="race-canvas"
        viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
        role="img"
        aria-label="Pixel grand prix circuit"
        style={{ width: "100%", height: "auto", marginTop: 8, borderRadius: 8, background: "#1a3d2a" }}
      >
        <defs>
          <pattern id="grass" width="16" height="16" patternUnits="userSpaceOnUse">
            <rect width="16" height="16" fill="#1a3d2a" />
            <rect width="8" height="8" fill="#164032" />
            <rect x="8" y="8" width="8" height="8" fill="#164032" />
          </pattern>
        </defs>
        <rect width={VIEW_W} height={VIEW_H} fill="url(#grass)" />
        <path
          d={pathD(TRACK_POINTS)}
          fill="none"
          stroke="#2a2e36"
          strokeWidth={TRACK_HALF_W * 2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <path
          d={pathD(TRACK_POINTS)}
          fill="none"
          stroke="#e10600"
          strokeWidth={5}
          strokeDasharray="12 10"
          strokeLinejoin="round"
          opacity={0.85}
        />
        <path
          d={pathD(TRACK_POINTS)}
          fill="none"
          stroke="#c8ccd4"
          strokeWidth={1.5}
          strokeDasharray="6 10"
          strokeLinejoin="round"
          opacity={0.35}
        />
        <rect x={92} y={160} width={16} height={40} fill="#fff" opacity={0.85} />
        <rect x={92} y={160} width={8} height={8} fill="#111" />
        <rect x={100} y={168} width={8} height={8} fill="#111" />
        <rect x={92} y={176} width={8} height={8} fill="#111" />
        <rect x={100} y={184} width={8} height={8} fill="#111" />
        <rect x={92} y={192} width={8} height={8} fill="#111" />

        {cars.current.map((c, i) => {
          const prog = c.finished ? 0.999 : c.progress;
          const w = worldFromProgress(prog, c.lateral);
          const deg = (w.angle * 180) / Math.PI + 90;
          return (
            <g key={i} transform={`translate(${w.x}, ${w.y}) rotate(${deg})`}>
              <foreignObject x={-16} y={-8} width={32} height={16}>
                <div style={{ display: "flex", justifyContent: "center" }}>
                  <CarSprite teamId={c.team} />
                </div>
              </foreignObject>
              {!c.ai && <circle cx={0} cy={12} r={2.5} fill="#fff" opacity={0.95} />}
            </g>
          );
        })}
      </svg>
    </div>
  );
}
