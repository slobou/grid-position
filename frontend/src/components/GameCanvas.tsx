"use client";

import { useEffect, useRef } from "react";
import { rivalTeam, type Team } from "@/lib/teams";
import {
  GRID_SIZE,
  LAPS,
  TRACK_LEN,
  LANE_MAX,
  createRace,
  progressToLap,
  IN_LEFT,
  IN_RIGHT,
  IN_ACCEL,
  IN_BRAKE,
  IN_COAST,
  type RaceFrame,
} from "@/lib/sim";
import { sampleCenterline, trackPose } from "@/lib/track";
import { playSkid, setEngineSpeed, startEngine, stopEngine } from "@/lib/sound";

export type StartInfo = { reactionMs: number; jumped: boolean };

type Props = {
  seed: string;
  team: Team;
  /** Once true, run lights then race. */
  armed: boolean;
  onFrame?: (frame: RaceFrame, log: number[]) => void;
  onFinish?: (frame: RaceFrame, log: number[]) => void;
  onStartInfo?: (info: StartInfo) => void;
  heldInput?: number | null;
};

type Phase = "lights" | "racing" | "done";

export default function GameCanvas({
  seed,
  team,
  armed,
  onFrame,
  onFinish,
  onStartInfo,
  heldInput,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const keys = useRef({ left: false, right: false, up: false, down: false });
  const raceRef = useRef<ReturnType<typeof createRace> | null>(null);
  const frameRef = useRef<RaceFrame | null>(null);
  const cam = useRef({ x: 0, y: 0 });
  const phase = useRef<Phase>("lights");
  const lightsOn = useRef(0);
  const lightsOutAt = useRef(0);
  const reactionMs = useRef(200);
  const jumped = useRef(false);
  const launchArmed = useRef(false);
  const lastSkid = useRef(0);
  const tickAcc = useRef(0);
  const startLogged = useRef(false);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (["ArrowLeft", "a", "A"].includes(e.key)) keys.current.left = true;
      if (["ArrowRight", "d", "D"].includes(e.key)) keys.current.right = true;
      if (["ArrowUp", "w", "W"].includes(e.key)) keys.current.up = true;
      if (["ArrowDown", "s", "S"].includes(e.key)) keys.current.down = true;
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", " "].includes(e.key)) e.preventDefault();
    };
    const up = (e: KeyboardEvent) => {
      if (["ArrowLeft", "a", "A"].includes(e.key)) keys.current.left = false;
      if (["ArrowRight", "d", "D"].includes(e.key)) keys.current.right = false;
      if (["ArrowUp", "w", "W"].includes(e.key)) keys.current.up = false;
      if (["ArrowDown", "s", "S"].includes(e.key)) keys.current.down = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);

  useEffect(() => {
    phase.current = "lights";
    lightsOn.current = 0;
    lightsOutAt.current = 0;
    reactionMs.current = 200;
    jumped.current = false;
    launchArmed.current = false;
    startLogged.current = false;
    raceRef.current = null;
    frameRef.current = null;
    cam.current = { x: 0, y: 0 };
    tickAcc.current = 0;
    stopEngine();
  }, [seed, armed]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let last = performance.now();
    let lightTimer = 0;

    const resize = () => {
      const parent = canvas.parentElement;
      const w = parent?.clientWidth || 720;
      const h = Math.min(560, Math.max(400, Math.floor(w * 0.7)));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const inputNow = () => {
      if (heldInput != null) return heldInput;
      if (keys.current.left) return IN_LEFT;
      if (keys.current.right) return IN_RIGHT;
      if (keys.current.up) return IN_ACCEL;
      if (keys.current.down) return IN_BRAKE;
      return IN_COAST;
    };

    const wantsLaunch = () => keys.current.up || heldInput === IN_ACCEL;

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;

      if (armed && phase.current === "lights") {
        lightTimer += dt;
        // Five red lights, ~0.8s apart
        if (lightsOn.current < 5 && lightTimer > 0.75) {
          lightsOn.current += 1;
          lightTimer = 0;
        }
        if (lightsOn.current === 5 && lightsOutAt.current === 0) {
          // Random hold 0.2–2.5s then lights out
          const hold = 0.2 + Math.random() * 2.3;
          lightsOutAt.current = now + hold * 1000;
        }
        // Jump start: accel while lights still on
        if (lightsOn.current > 0 && lightsOutAt.current !== 0 && now < lightsOutAt.current && wantsLaunch()) {
          jumped.current = true;
          reactionMs.current = 0;
          phase.current = "racing";
          raceRef.current = createRace(seed, 0);
          frameRef.current = raceRef.current.snapshot();
          startEngine();
          if (!startLogged.current) {
            startLogged.current = true;
            onStartInfo?.({ reactionMs: 0, jumped: true });
          }
        } else if (lightsOutAt.current && now >= lightsOutAt.current) {
          lightsOn.current = 0; // lights out
          launchArmed.current = true;
          if (wantsLaunch()) {
            // Instant launch on the frame lights go out — still measure
            reactionMs.current = Math.max(1, Math.round(now - lightsOutAt.current));
            if (reactionMs.current < 100) reactionMs.current = 100; // clamp client display; contract rejects <100 unless 0
            // If somehow sub-100 without jump flag, bump to 100 for valid submit
            phase.current = "racing";
            raceRef.current = createRace(seed, reactionMs.current);
            frameRef.current = raceRef.current.snapshot();
            startEngine();
            if (!startLogged.current) {
              startLogged.current = true;
              onStartInfo?.({ reactionMs: reactionMs.current, jumped: false });
            }
          }
        }
        // After lights out, wait for first accel
        if (launchArmed.current && phase.current === "lights" && wantsLaunch()) {
          reactionMs.current = Math.round(now - lightsOutAt.current);
          if (reactionMs.current < 100) reactionMs.current = 100;
          if (reactionMs.current > 8000) reactionMs.current = 8000;
          phase.current = "racing";
          raceRef.current = createRace(seed, reactionMs.current);
          frameRef.current = raceRef.current.snapshot();
          startEngine();
          if (!startLogged.current) {
            startLogged.current = true;
            onStartInfo?.({ reactionMs: reactionMs.current, jumped: false });
          }
        }
      }

      if (armed && phase.current === "racing" && raceRef.current) {
        tickAcc.current += dt * 14;
        while (tickAcc.current >= 1 && phase.current === "racing") {
          tickAcc.current -= 1;
          const prevLane = frameRef.current?.cars[0].lane ?? 2;
          const frame = raceRef.current.step(inputNow());
          frameRef.current = frame;
          setEngineSpeed(frame.cars[0].speed);
          if (frame.cars[0].lane !== prevLane && now - lastSkid.current > 180) {
            playSkid();
            lastSkid.current = now;
          }
          onFrame?.(frame, raceRef.current.getLog());
          if (frame.done) {
            phase.current = "done";
            stopEngine();
            onFinish?.(frame, raceRef.current.getLog());
          }
        }
      }

      const frame = frameRef.current;
      if (frame) {
        const p = trackPose(frame.cars[0].progress, frame.cars[0].lane, LANE_MAX, TRACK_LEN, w, h);
        cam.current.x += (p.x - w / 2 - cam.current.x) * Math.min(1, dt * 3.5);
        cam.current.y += (p.y - h / 2 - cam.current.y) * Math.min(1, dt * 3.5);
      } else {
        // Grid view: look at start
        const p = trackPose(0, 2, LANE_MAX, TRACK_LEN, w, h);
        cam.current.x += (p.x - w / 2 - cam.current.x) * Math.min(1, dt * 2);
        cam.current.y += (p.y - h / 2 - cam.current.y) * Math.min(1, dt * 2);
      }

      drawScene(ctx, w, h, cam.current, frame, team, {
        lightsOn: lightsOn.current,
        phase: phase.current,
        reactionMs: reactionMs.current,
        jumped: jumped.current,
        armed,
      });
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
      stopEngine();
    };
  }, [armed, seed, team, onFrame, onFinish, onStartInfo, heldInput]);

  return <canvas ref={canvasRef} className="race-canvas" aria-label="Race track" />;
}

type LightState = {
  lightsOn: number;
  phase: Phase;
  reactionMs: number;
  jumped: boolean;
  armed: boolean;
};

function drawScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  cam: { x: number; y: number },
  frame: RaceFrame | null,
  team: Team,
  lights: LightState,
) {
  ctx.save();
  ctx.clearRect(0, 0, w, h);

  // Grass with subtle texture
  ctx.fillStyle = "#3d8f3a";
  ctx.fillRect(0, 0, w, h);
  ctx.translate(-cam.x * 0.5, -cam.y * 0.5);
  for (let i = 0; i < 120; i++) {
    const gx = ((i * 97) % (w + 200)) - 40;
    const gy = ((i * 53) % (h + 200)) - 40;
    ctx.fillStyle = i % 2 === 0 ? "#358234" : "#459a42";
    ctx.fillRect(gx, gy, 18, 10);
  }

  // Palm trees
  const palms = [
    [0.08, 0.2],
    [0.9, 0.25],
    [0.85, 0.75],
    [0.05, 0.55],
    [0.5, 0.08],
  ];
  for (const [px, py] of palms) {
    drawPalm(ctx, px * w, py * h);
  }

  const center = sampleCenterline(w, h, 100);
  // Tire barriers outside
  drawTiresAlong(ctx, center, 28);
  // Asphalt ribbon
  drawAsphalt(ctx, center, 22);
  // White edge lines
  drawEdgeLines(ctx, center, 20);
  // Kerbs at corners
  drawKerbsAlong(ctx, center, 19);

  // Start/finish
  const sf = trackPose(0, 2, LANE_MAX, TRACK_LEN, w, h);
  drawCheckered(ctx, sf.x, sf.y, sf.angle);

  if (frame && frame.cars[0].speed >= 3) {
    const p = trackPose(frame.cars[0].progress, frame.cars[0].lane, LANE_MAX, TRACK_LEN, w, h);
    ctx.strokeStyle = "rgba(255,255,255,0.28)";
    ctx.lineWidth = 1;
    for (let i = 0; i < 5; i++) {
      const a = p.angle + Math.PI + (i - 2) * 0.08;
      ctx.beginPath();
      ctx.moveTo(p.x - Math.cos(a) * 10, p.y - Math.sin(a) * 10);
      ctx.lineTo(p.x - Math.cos(a) * (20 + frame.cars[0].speed * 3), p.y - Math.sin(a) * (20 + frame.cars[0].speed * 3));
      ctx.stroke();
    }
  }

  if (frame) {
    const idxs = [...Array(GRID_SIZE).keys()].sort((a, b) => frame.cars[a].progress - frame.cars[b].progress);
    for (const i of idxs) {
      const car = frame.cars[i];
      const pos = trackPose(car.progress, car.lane, LANE_MAX, TRACK_LEN, w, h);
      const liver = i === 0 ? team : rivalTeam(team.id, i);
      drawCar(ctx, pos.x, pos.y, pos.angle, liver.primary, liver.secondary, i === 0);
    }
  } else {
    // Grid parked
    for (let i = 0; i < GRID_SIZE; i++) {
      const lane = 1 + (i % 3);
      const pos = trackPose(-i * 1.2, lane, LANE_MAX, TRACK_LEN, w, h);
      const liver = i === 0 ? team : rivalTeam(team.id, i);
      drawCar(ctx, pos.x, pos.y, pos.angle, liver.primary, liver.secondary, i === 0);
    }
  }

  ctx.restore();

  drawHud(ctx, w, h, frame, team, lights);
  drawStartLights(ctx, w, lights);
}

function drawAsphalt(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], half: number) {
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = "#4a5560";
  ctx.lineWidth = half * 2;
  ctx.beginPath();
  pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
  ctx.closePath();
  ctx.stroke();
  ctx.strokeStyle = "#3a424c";
  ctx.lineWidth = half * 2 - 6;
  ctx.stroke();
}

function drawEdgeLines(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], half: number) {
  ctx.strokeStyle = "rgba(255,255,255,0.85)";
  ctx.lineWidth = 2;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const x = a.x + Math.cos(ang + Math.PI / 2) * half * side;
      const y = a.y + Math.sin(ang + Math.PI / 2) * half * side;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}

function drawKerbsAlong(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], half: number) {
  const corners = [20, 21, 22, 23, 24, 35, 36, 37, 38, 50, 51, 52, 53];
  for (const idx of corners) {
    if (idx >= pts.length - 1) continue;
    const a = pts[idx];
    const b = pts[idx + 1];
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    for (let s = 0; s < 6; s++) {
      const t = s / 6;
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      for (const side of [-1, 1]) {
        const ox = Math.cos(ang + Math.PI / 2) * (half + 2) * side;
        const oy = Math.sin(ang + Math.PI / 2) * (half + 2) * side;
        ctx.fillStyle = s % 2 === 0 ? "#e10600" : "#f8fafc";
        ctx.fillRect(x + ox - 3, y + oy - 2, 6, 4);
      }
    }
  }
}

function drawTiresAlong(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], half: number) {
  for (let i = 0; i < pts.length; i += 3) {
    const a = pts[i];
    const b = pts[Math.min(i + 1, pts.length - 1)];
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    for (const side of [-1, 1]) {
      const x = a.x + Math.cos(ang + Math.PI / 2) * (half + 10) * side;
      const y = a.y + Math.sin(ang + Math.PI / 2) * (half + 10) * side;
      drawTireStack(ctx, x, y);
    }
  }
}

function drawTireStack(ctx: CanvasRenderingContext2D, x: number, y: number) {
  const colors = ["#111", "#e10600", "#f8fafc"];
  for (let r = 0; r < 3; r++) {
    ctx.beginPath();
    ctx.arc(x + r * 0.5, y - r * 3, 4, 0, Math.PI * 2);
    ctx.fillStyle = colors[r % 3];
    ctx.fill();
    ctx.strokeStyle = "#222";
    ctx.lineWidth = 0.5;
    ctx.stroke();
  }
}

function drawPalm(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.fillStyle = "#5b3a1a";
  ctx.fillRect(x - 2, y - 18, 4, 22);
  ctx.fillStyle = "#1f7a3a";
  for (let i = 0; i < 5; i++) {
    const a = -Math.PI / 2 + (i - 2) * 0.45;
    ctx.beginPath();
    ctx.moveTo(x, y - 18);
    ctx.quadraticCurveTo(x + Math.cos(a) * 16, y - 18 + Math.sin(a) * 12, x + Math.cos(a) * 22, y - 10 + Math.sin(a) * 8);
    ctx.strokeStyle = "#1f7a3a";
    ctx.lineWidth = 3;
    ctx.stroke();
  }
}

function drawCheckered(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const size = 5;
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 2; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? "#111" : "#f8fafc";
      ctx.fillRect(-5 + c * size, -24 + r * size, size, size);
    }
  }
  ctx.restore();
}

function drawCar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  color: string,
  accent: string,
  player: boolean,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.fillStyle = "#111";
  ctx.fillRect(-7, -5, 4, 3);
  ctx.fillRect(3, -5, 4, 3);
  ctx.fillRect(-7, 2, 4, 3);
  ctx.fillRect(3, 2, 4, 3);
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(11, 0);
  ctx.lineTo(2, -4);
  ctx.lineTo(-8, -3.5);
  ctx.lineTo(-10, 0);
  ctx.lineTo(-8, 3.5);
  ctx.lineTo(2, 4);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.fillRect(6, -1.5, 5, 3);
  ctx.strokeStyle = "#cbd5e1";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(-1, 0, 2.2, 0, Math.PI * 2);
  ctx.stroke();
  if (player) {
    ctx.strokeStyle = "#fde68a";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(-12, -7, 24, 14);
  }
  ctx.restore();
}

function drawStartLights(ctx: CanvasRenderingContext2D, w: number, lights: LightState) {
  if (!lights.armed || lights.phase === "done") return;
  if (lights.phase === "racing" && lights.lightsOn === 0) return;
  const bw = 220;
  const bh = 36;
  const x = (w - bw) / 2;
  const y = 56;
  ctx.fillStyle = "rgba(10,10,12,0.85)";
  ctx.fillRect(x, y, bw, bh);
  for (let i = 0; i < 5; i++) {
    const on = i < lights.lightsOn;
    ctx.beginPath();
    ctx.arc(x + 28 + i * 42, y + 18, 10, 0, Math.PI * 2);
    ctx.fillStyle = on ? "#e10600" : "#2a2a2e";
    ctx.fill();
    ctx.strokeStyle = "#555";
    ctx.stroke();
  }
}

function drawHud(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame: RaceFrame | null,
  team: Team,
  lights: LightState,
) {
  // Timing tower
  ctx.fillStyle = "rgba(10,12,16,0.82)";
  ctx.fillRect(w - 148, 12, 136, 168);
  ctx.fillStyle = "#e10600";
  ctx.font = "italic bold 18px 'Barlow Condensed', sans-serif";
  ctx.fillText("F1", w - 136, 34);
  ctx.fillStyle = "#e2e8f0";
  ctx.font = "12px 'Barlow Condensed', sans-serif";
  ctx.fillText("TIMING", w - 110, 34);
  if (frame) {
    frame.order.slice(0, 10).forEach((idx, i) => {
      const y = 52 + i * 12;
      const label = idx === 0 ? team.short : rivalTeam(team.id, idx).short;
      ctx.fillStyle = idx === 0 ? team.primary : "#94a3b8";
      ctx.fillText(`${i + 1}  ${label}`, w - 136, y);
    });
  }

  ctx.fillStyle = "rgba(10,12,16,0.82)";
  ctx.fillRect(12, 12, 130, 72);
  ctx.fillStyle = "#f8fafc";
  ctx.font = "bold 28px 'Barlow Condensed', sans-serif";
  ctx.fillText(frame ? `P${frame.playerPlace}` : "GRID", 22, 42);
  ctx.font = "13px 'Barlow Condensed', sans-serif";
  ctx.fillStyle = "#94a3b8";
  const lap = frame ? progressToLap(frame.cars[0].progress) : 1;
  ctx.fillText(`LAP ${lap}/${LAPS}`, 22, 62);
  ctx.fillStyle = team.primary;
  ctx.fillText(team.short, 88, 62);

  if (lights.phase === "racing" || lights.phase === "done") {
    ctx.fillStyle = "rgba(10,12,16,0.82)";
    ctx.fillRect(12, 92, 130, 28);
    ctx.fillStyle = lights.jumped ? "#fda4af" : "#86efac";
    ctx.font = "13px 'Barlow Condensed', sans-serif";
    ctx.fillText(
      lights.jumped ? "JUMP START" : `Reacción ${(lights.reactionMs / 1000).toFixed(3)} s`,
      20,
      110,
    );
  }

  if (frame) {
    ctx.fillStyle = "rgba(10,12,16,0.82)";
    ctx.fillRect(12, h - 48, 90, 36);
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 18px 'Barlow Condensed', sans-serif";
    ctx.fillText(`${frame.cars[0].speed * 48} km/h`, 20, h - 24);
  }

  if (frame?.done) {
    ctx.fillStyle = "rgba(10,12,16,0.6)";
    ctx.fillRect(0, h / 2 - 40, w, 80);
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 34px 'Barlow Condensed', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(
      frame.playerPlace === 1 ? "CHECKERED — P1" : `FINISHED — P${frame.playerPlace}`,
      w / 2,
      h / 2 + 12,
    );
    ctx.textAlign = "start";
  }

  if (lights.armed && lights.phase === "lights") {
    ctx.fillStyle = "rgba(10,12,16,0.55)";
    ctx.fillRect(0, h - 40, w, 40);
    ctx.fillStyle = "#f8fafc";
    ctx.font = "14px 'Barlow Condensed', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("Lights… wait for lights out, then Accel / ↑", w / 2, h - 16);
    ctx.textAlign = "start";
  }
}
