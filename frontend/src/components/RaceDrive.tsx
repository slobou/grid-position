"use client";

import { useEffect, useRef, useState } from "react";
import { getPixelCar } from "@/lib/pixelCars";
import { teamById } from "@/lib/teams";
import {
  CURB_W,
  LAPS,
  MAX_RACE_MS,
  MIN_RACE_MS,
  TRACK_HALF_W,
  TRACK_LENGTH,
  TRACK_POINTS,
  VIEW_H,
  VIEW_W,
  WORLD_H,
  WORLD_W,
  mixSeed,
  pathSvg,
  projectPoint,
  sampleAhead,
  sampleAt,
  surfaceAt,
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
  x: number;
  y: number;
  angle: number;
  speed: number;
  team: number;
  ai: boolean;
  /** Continuous lap progress (laps + fraction). */
  raceDist: number;
  lastProgress: number;
  finished: boolean;
  finishMs: number;
  place: number;
};

const MAX_SPEED = 260;
const ACCEL = 200;
const BRAKE = 340;
const COAST_DRAG = 24;
const GRASS_DRAG = 140;
const CURB_DRAG = 48;
const STEER_RATE = 3.1; // rad/s — snappy enough for hairpins
const JUMP_LOCK_MS = 900;
const LAUNCH_BOOST_MS = 1400;
const CAM_LERP = 0.14;

function wrapDelta(a: number, b: number): number {
  let d = a - b;
  while (d > 0.5) d -= 1;
  while (d < -0.5) d += 1;
  return d;
}

function normAngle(a: number): number {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function formatGap(ms: number): string {
  if (ms <= 0) return "—";
  if (ms < 1000) return `+${ms}ms`;
  return `+${(ms / 1000).toFixed(2)}s`;
}

export function RaceDrive({ teamId, seed, reactionMs, jumped, onFinish }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const miniRef = useRef<HTMLCanvasElement>(null);
  const keys = useRef<Keys>({ up: false, down: false, left: false, right: false });
  const cars = useRef<CarState[]>([]);
  const cam = useRef({ x: WORLD_W / 2, y: WORLD_H / 2 });
  const startedAt = useRef(0);
  const raf = useRef(0);
  const finishedRef = useRef(false);
  const offTrackMs = useRef(0);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;
  const classShown = useRef(false);

  const [hud, setHud] = useState({
    lap: 1,
    speed: 0,
    place: 1,
    elapsed: 0,
    gap: "—",
    locked: jumped,
    surface: "asphalt",
  });
  const [classification, setClassification] = useState<
    { place: number; team: number; timeMs: number; you: boolean }[] | null
  >(null);

  useEffect(() => {
    const seedBig = BigInt(seed);
    const rivals = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter((t) => t !== teamId).slice(0, 4);
    const startProg = 0.02;
    const launchBias = jumped ? -0.004 : Math.max(0, (380 - reactionMs) / 90_000);

    const spawn = (team: number, lateral: number, ai: boolean, bias: number): CarState => {
      const w = worldFromProgress(startProg + bias, lateral);
      return {
        x: w.x,
        y: w.y,
        angle: w.angle,
        speed: 0,
        team,
        ai,
        raceDist: startProg + bias,
        lastProgress: startProg + bias,
        finished: false,
        finishMs: 0,
        place: 1,
      };
    };

    cars.current = [
      spawn(teamId, -14, false, launchBias),
      ...rivals.map((t, i) => spawn(t, -8 + i * 8, true, -0.001 * i)),
    ];

    const p0 = cars.current[0]!;
    cam.current = { x: p0.x, y: p0.y };
    startedAt.current = performance.now();
    finishedRef.current = false;
    classShown.current = false;
    offTrackMs.current = 0;
    keys.current = { up: false, down: false, left: false, right: false };
    setClassification(null);

    const down = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (["w", "arrowup", "s", "arrowdown", "a", "arrowleft", "d", "arrowright"].includes(k)) {
        e.preventDefault();
      }
      if (k === "w" || k === "arrowup") keys.current.up = true;
      if (k === "s" || k === "arrowdown") keys.current.down = true;
      if (k === "a" || k === "arrowleft") keys.current.left = true;
      if (k === "d" || k === "arrowright") keys.current.right = true;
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
    let hudAcc = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.04, (now - last) / 1000);
      last = now;
      const elapsed = now - startedAt.current;
      const lockLeft = jumped ? Math.max(0, JUMP_LOCK_MS - elapsed) : 0;
      const launchBoost = !jumped && elapsed < LAUNCH_BOOST_MS;
      const list = cars.current;

      for (let i = 0; i < list.length; i++) {
        const c = list[i]!;
        if (c.finished) continue;

        const proj = projectPoint(c.x, c.y);
        const surf = surfaceAt(proj.dist);
        const onGrass = surf === "grass";
        const onCurb = surf === "curb";

        // Progress / lap (handle wrap)
        const dProg = wrapDelta(proj.progress, c.lastProgress);
        if (dProg > -0.4) {
          c.raceDist += dProg;
        }
        c.lastProgress = proj.progress;

        if (c.ai) {
          const look = sampleAhead(proj.progress, 100 + mixSeed(seedBig, 20 + i) * 50);
          const linePull = sampleAt(proj.progress + 0.008);
          const lane = mixSeed(seedBig, 50 + i) * 16 - 8;
          const aimX = look.x * 0.65 + (linePull.x + linePull.nx * lane) * 0.35;
          const aimY = look.y * 0.65 + (linePull.y + linePull.ny * lane) * 0.35;
          const angErr = normAngle(Math.atan2(aimY - c.y, aimX - c.x) - c.angle);

          const skill = 0.72 + mixSeed(seedBig, 70 + i) * 0.16;
          const bend = Math.max(look.bend, sampleAhead(proj.progress, 160).bend);
          const targetSpeed = MAX_SPEED * skill * (1 - bend * 0.62) * (onGrass ? 0.4 : 1);
          if (c.speed < targetSpeed) c.speed += ACCEL * 0.7 * dt;
          else c.speed -= BRAKE * 0.55 * dt;
          c.angle += Math.max(-STEER_RATE, Math.min(STEER_RATE, angErr * 3.4)) * dt;
        } else if (lockLeft > 0) {
          c.speed = Math.max(0, c.speed - BRAKE * dt);
        } else {
          // Stronger steer when crawling so you can recover from grass
          const steerMul = 0.55 + Math.min(1, c.speed / 110) * 0.55;
          if (keys.current.left) c.angle -= STEER_RATE * steerMul * dt;
          if (keys.current.right) c.angle += STEER_RATE * steerMul * dt;
          if (keys.current.up) {
            const boost = launchBoost ? 1.35 : 1;
            c.speed += ACCEL * boost * (onGrass ? 0.45 : 1) * dt;
          }
          if (keys.current.down) c.speed -= BRAKE * dt;
          if (onGrass) offTrackMs.current += dt * 1000;
        }

        // Soft tow back toward the ribbon if deep in runoff (playability)
        if (proj.dist > TRACK_HALF_W + 18) {
          c.x -= proj.sample.nx * proj.lateral * 1.8 * dt;
          c.y -= proj.sample.ny * proj.lateral * 1.8 * dt;
        }

        // Grip: turning bleeds speed slightly (arcade but grippy)
        const turnTax = c.ai ? 0 : keys.current.left || keys.current.right ? 14 : 0;
        c.speed -= (COAST_DRAG + turnTax) * dt;
        if (onCurb) c.speed -= CURB_DRAG * dt;
        if (onGrass) c.speed -= GRASS_DRAG * dt;
        c.speed = Math.max(0, Math.min(MAX_SPEED * (onGrass ? 0.5 : 1), c.speed));

        c.x += Math.cos(c.angle) * c.speed * dt;
        c.y += Math.sin(c.angle) * c.speed * dt;

        // Soft world clamp
        c.x = Math.max(40, Math.min(WORLD_W - 40, c.x));
        c.y = Math.max(40, Math.min(WORLD_H - 40, c.y));

        if (c.raceDist >= LAPS) {
          c.raceDist = LAPS;
          c.finished = true;
          c.finishMs = Math.floor(elapsed);
          c.speed = 0;
        }
      }

      // Places by raceDist (or finish time)
      const order = [...list].sort((a, b) => {
        if (a.finished && b.finished) return a.finishMs - b.finishMs;
        if (a.finished) return -1;
        if (b.finished) return 1;
        return b.raceDist - a.raceDist;
      });
      order.forEach((c, idx) => {
        c.place = idx + 1;
      });

      const player = list[0]!;
      const place = player.place;

      // Gap to car ahead (estimate from raceDist delta * rough pace)
      let gapStr = "LEADER";
      if (place > 1) {
        const ahead = order[place - 2]!;
        const dDist = (ahead.raceDist - player.raceDist) * TRACK_LENGTH;
        const pace = Math.max(80, player.speed);
        gapStr = formatGap(Math.floor((dDist / pace) * 1000));
      }

      // Camera follow
      cam.current.x += (player.x - cam.current.x) * CAM_LERP;
      cam.current.y += (player.y - cam.current.y) * CAM_LERP;

      hudAcc += dt;
      if (hudAcc > 0.08) {
        hudAcc = 0;
        const proj = projectPoint(player.x, player.y);
        setHud({
          lap: Math.min(LAPS, Math.floor(player.raceDist) + 1),
          speed: Math.round(player.speed),
          place,
          elapsed: Math.floor(elapsed),
          gap: gapStr,
          locked: lockLeft > 0,
          surface: surfaceAt(proj.dist),
        });
      }

      draw();

      if (player.finished && !finishedRef.current) {
        finishedRef.current = true;
        const raceMs = Math.max(MIN_RACE_MS, Math.min(MAX_RACE_MS, player.finishMs));
        const table = order.map((c) => ({
          place: c.place,
          team: c.team,
          timeMs: c.finished ? c.finishMs : Math.floor(elapsed),
          you: !c.ai,
        }));
        setClassification(table);
        classShown.current = true;
        window.setTimeout(() => {
          onFinishRef.current({
            raceMs,
            place,
            lap: LAPS,
            offTrackMs: Math.floor(offTrackMs.current),
          });
        }, 2200);
        return;
      }

      if (elapsed > MAX_RACE_MS && !finishedRef.current) {
        finishedRef.current = true;
        onFinishRef.current({
          raceMs: MAX_RACE_MS,
          place,
          lap: Math.min(LAPS, Math.floor(player.raceDist) + 1),
          offTrackMs: Math.floor(offTrackMs.current),
        });
        return;
      }

      raf.current = requestAnimationFrame(tick);
    };

    const drawTrack = (ctx: CanvasRenderingContext2D) => {
      // Grass fill
      ctx.fillStyle = "#1a3d2a";
      ctx.fillRect(0, 0, WORLD_W, WORLD_H);
      // Checker grass texture
      ctx.fillStyle = "#164032";
      for (let y = 0; y < WORLD_H; y += 32) {
        for (let x = 0; x < WORLD_W; x += 32) {
          if (((x + y) / 32) % 2 === 0) ctx.fillRect(x, y, 16, 16);
        }
      }

      const d = pathSvg(TRACK_POINTS);
      const path = new Path2D(d);

      // Runoff
      ctx.strokeStyle = "#3d5c2e";
      ctx.lineWidth = (TRACK_HALF_W + CURB_W + 22) * 2;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.stroke(path);

      // Curbs (red/white dash illusion via two strokes)
      ctx.strokeStyle = "#e10600";
      ctx.lineWidth = (TRACK_HALF_W + CURB_W) * 2;
      ctx.stroke(path);
      ctx.save();
      ctx.setLineDash([18, 18]);
      ctx.strokeStyle = "#f2f4f7";
      ctx.lineWidth = (TRACK_HALF_W + CURB_W) * 2;
      ctx.stroke(path);
      ctx.restore();

      // Asphalt
      ctx.strokeStyle = "#2a2e36";
      ctx.lineWidth = TRACK_HALF_W * 2;
      ctx.stroke(path);

      // Center dashed
      ctx.save();
      ctx.setLineDash([14, 16]);
      ctx.strokeStyle = "rgba(200,204,212,0.35)";
      ctx.lineWidth = 2;
      ctx.stroke(path);
      ctx.restore();

      // Start/finish
      const sf = sampleAt(0);
      ctx.save();
      ctx.translate(sf.x, sf.y);
      ctx.rotate(Math.atan2(sf.ty, sf.tx));
      for (let i = -4; i < 4; i++) {
        for (let j = 0; j < 2; j++) {
          ctx.fillStyle = (i + j) % 2 === 0 ? "#fff" : "#111";
          ctx.fillRect(j * 10 - 4, i * 12, 10, 12);
        }
      }
      ctx.restore();
    };

    const draw = () => {
      const canvas = canvasRef.current;
      const mini = miniRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const scale = window.devicePixelRatio || 1;
      if (canvas.width !== VIEW_W * scale) {
        canvas.width = VIEW_W * scale;
        canvas.height = VIEW_H * scale;
        canvas.style.width = `${VIEW_W}px`;
        canvas.style.height = `${VIEW_H}px`;
      }
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.clearRect(0, 0, VIEW_W, VIEW_H);

      const cx = cam.current.x;
      const cy = cam.current.y;
      ctx.save();
      ctx.translate(VIEW_W / 2 - cx, VIEW_H / 2 - cy);
      drawTrack(ctx);

      for (const c of cars.current) {
        const team = teamById(c.team);
        const sprite = getPixelCar(team, 2);
        ctx.save();
        ctx.translate(c.x, c.y);
        ctx.rotate(c.angle + Math.PI / 2);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(sprite, -sprite.width / 2, -sprite.height / 2);
        if (!c.ai) {
          ctx.fillStyle = "#fff";
          ctx.beginPath();
          ctx.arc(0, sprite.height / 2 + 6, 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      ctx.restore();

      // Minimap
      if (mini) {
        const mctx = mini.getContext("2d");
        if (mctx) {
          const mw = 160;
          const mh = 110;
          const mscale = Math.min(mw / WORLD_W, mh / WORLD_H) * 0.92;
          mini.width = mw * scale;
          mini.height = mh * scale;
          mini.style.width = `${mw}px`;
          mini.style.height = `${mh}px`;
          mctx.setTransform(scale, 0, 0, scale, 0, 0);
          mctx.fillStyle = "rgba(8,10,14,0.82)";
          mctx.fillRect(0, 0, mw, mh);
          mctx.save();
          mctx.translate(mw / 2, mh / 2);
          mctx.scale(mscale, mscale);
          mctx.translate(-WORLD_W / 2, -WORLD_H / 2);
          mctx.strokeStyle = "#4a5568";
          mctx.lineWidth = TRACK_HALF_W * 2;
          mctx.lineJoin = "round";
          mctx.stroke(new Path2D(pathSvg()));
          mctx.strokeStyle = "#c8ccd4";
          mctx.lineWidth = 8;
          mctx.stroke(new Path2D(pathSvg()));
          for (const c of cars.current) {
            mctx.fillStyle = c.ai ? teamById(c.team).primary : "#fff";
            mctx.beginPath();
            mctx.arc(c.x, c.y, c.ai ? 14 : 18, 0, Math.PI * 2);
            mctx.fill();
          }
          mctx.restore();
          mctx.strokeStyle = "rgba(225,6,0,0.7)";
          mctx.lineWidth = 2;
          mctx.strokeRect(1, 1, mw - 2, mh - 2);
        }
      }
    };

    // Playtest hook — read pose / nudge keys from automation
    (window as unknown as { __gridRace?: unknown }).__gridRace = {
      player: () => {
        const c = cars.current[0];
        if (!c) return null;
        const proj = projectPoint(c.x, c.y);
        return {
          x: c.x,
          y: c.y,
          angle: c.angle,
          speed: c.speed,
          raceDist: c.raceDist,
          place: c.place,
          progress: proj.progress,
        };
      },
      setKeys: (k: Partial<Keys>) => {
        Object.assign(keys.current, k);
      },
    };

    raf.current = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf.current);
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      delete (window as unknown as { __gridRace?: unknown }).__gridRace;
    };
  }, [jumped, reactionMs, seed, teamId]);

  return (
    <div className="race-stage" style={{ position: "relative" }}>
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
          <div className="label">Gap</div>
          <div className="value" style={{ fontSize: 16 }}>
            {hud.gap}
          </div>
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
        <p className="controls-hint">
          WASD / arrows · asphalt grips, grass kills speed · {LAPS} laps
          {hud.surface === "grass" ? " · OFF TRACK" : hud.surface === "curb" ? " · curbs" : ""}
        </p>
      )}

      <div style={{ position: "relative", marginTop: 8 }}>
        <canvas
          ref={canvasRef}
          width={VIEW_W}
          height={VIEW_H}
          role="img"
          aria-label="Top-down circuit race"
          style={{
            width: "100%",
            maxWidth: VIEW_W,
            height: "auto",
            borderRadius: 8,
            background: "#1a3d2a",
            display: "block",
          }}
        />
        <canvas
          ref={miniRef}
          width={160}
          height={110}
          aria-label="Minimap"
          style={{
            position: "absolute",
            right: 10,
            top: 10,
            borderRadius: 6,
            pointerEvents: "none",
          }}
        />
      </div>

      {classification && (
        <div className="panel" style={{ marginTop: 12 }} role="dialog" aria-label="Race classification">
          <div className="banner">Classification</div>
          <div className="tower" style={{ marginTop: 10 }}>
            <div className="tower-head" role="row">
              <span>Pos</span>
              <span>Driver</span>
              <span>Time</span>
              <span></span>
              <span></span>
            </div>
            {classification.map((row) => {
              const t = teamById(row.team);
              return (
                <div key={row.place} className={`tower-row${row.you ? " you" : ""}`} role="row">
                  <span className="pos-badge" style={{ ["--team" as string]: t.primary }}>
                    {row.place}
                  </span>
                  <span className="driver">
                    <span className="bar" style={{ ["--team" as string]: t.primary }} />
                    <span className="driver-meta">
                      <span className="code">{row.you ? "YOU" : t.short}</span>
                      <span className="team-name">{t.name}</span>
                    </span>
                  </span>
                  <span>{(row.timeMs / 1000).toFixed(2)}s</span>
                  <span></span>
                  <span></span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
