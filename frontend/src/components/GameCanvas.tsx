"use client";

import { useEffect, useRef } from "react";
import {
  AI_COLORS,
  teamById,
  type Team,
} from "@/lib/teams";
import {
  GRID_SIZE,
  LAPS,
  TRACK_LEN,
  createRace,
  progressToLap,
  trackPoint,
  IN_LEFT,
  IN_RIGHT,
  IN_ACCEL,
  IN_BRAKE,
  IN_COAST,
  type RaceFrame,
} from "@/lib/sim";
import { playSkid, setEngineSpeed, startEngine, stopEngine } from "@/lib/sound";

type Props = {
  seed: string;
  team: Team;
  running: boolean;
  onFrame?: (frame: RaceFrame, log: number[]) => void;
  onFinish?: (frame: RaceFrame, log: number[]) => void;
  heldInput?: number | null;
};

export default function GameCanvas({ seed, team, running, onFrame, onFinish, heldInput }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const keys = useRef({ left: false, right: false, up: false, down: false });
  const raceRef = useRef<ReturnType<typeof createRace> | null>(null);
  const frameRef = useRef<RaceFrame | null>(null);
  const cam = useRef({ x: 0, y: 0 });
  const finished = useRef(false);
  const lastSkid = useRef(0);
  const tickAcc = useRef(0);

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
    finished.current = false;
    raceRef.current = createRace(seed);
    frameRef.current = raceRef.current.snapshot();
    cam.current = { x: 0, y: 0 };
    tickAcc.current = 0;
    if (running) startEngine();
    return () => stopEngine();
  }, [seed, running]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let raf = 0;
    let last = performance.now();

    const resize = () => {
      const parent = canvas.parentElement;
      const w = parent?.clientWidth || 640;
      const h = Math.min(520, Math.max(360, Math.floor(w * 0.72)));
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

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      const cx = w / 2;
      const cy = h / 2 + 10;
      const rx = Math.min(w, h) * 0.38;
      const ry = Math.min(w, h) * 0.26;

      if (running && raceRef.current && !finished.current) {
        tickAcc.current += dt * 14; // ~14 sim ticks / sec
        while (tickAcc.current >= 1 && !finished.current) {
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
            finished.current = true;
            stopEngine();
            onFinish?.(frame, raceRef.current.getLog());
          }
        }
      }

      const frame = frameRef.current;
      if (frame) {
        const p = trackPoint(frame.cars[0].progress, frame.cars[0].lane, cx, cy, rx, ry);
        cam.current.x += (p.x - cx - cam.current.x) * Math.min(1, dt * 4);
        cam.current.y += (p.y - cy - cam.current.y) * Math.min(1, dt * 4);
      }

      drawScene(ctx, w, h, cx, cy, rx, ry, cam.current, frame, team, now);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", resize);
    };
  }, [running, seed, team, onFrame, onFinish, heldInput]);

  return <canvas ref={canvasRef} className="race-canvas" aria-label="Race track" />;
}

function drawScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  cam: { x: number; y: number },
  frame: RaceFrame | null,
  team: Team,
  now: number,
) {
  ctx.save();
  ctx.clearRect(0, 0, w, h);

  // Atmosphere grass
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#3f7a3a");
  g.addColorStop(1, "#2d5a2a");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  ctx.translate(-cam.x * 0.35, -cam.y * 0.35);

  // Grandstands
  drawGrandstand(ctx, cx - rx - 36, cy - 40, 28, 80);
  drawGrandstand(ctx, cx + rx + 8, cy - 40, 28, 80);
  drawGrandstand(ctx, cx - 70, cy - ry - 42, 140, 22);

  // Outer grass oval shadow
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx + 22, ry + 22, 0, 0, Math.PI * 2);
  ctx.fillStyle = "#245022";
  ctx.fill();

  // Asphalt
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx + 8, ry + 8, 0, 0, Math.PI * 2);
  ctx.fillStyle = "#2a2e33";
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx - 48, ry - 36, 0, 0, Math.PI * 2);
  ctx.fillStyle = "#3f7a3a";
  ctx.fill();

  // Red/white kerbs
  drawKerbs(ctx, cx, cy, rx + 8, ry + 8, rx - 4, ry - 4);
  drawKerbs(ctx, cx, cy, rx - 48, ry - 36, rx - 56, ry - 42);

  // Lane marks
  ctx.strokeStyle = "rgba(255,255,255,0.18)";
  ctx.setLineDash([8, 10]);
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx - 20, ry - 16, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);

  // Start/finish checkered
  const sf = trackPoint(0, 2, cx, cy, rx, ry);
  drawCheckered(ctx, sf.x, sf.y, sf.angle);

  // Speed lines behind player
  if (frame && frame.cars[0].speed >= 3) {
    const p = trackPoint(frame.cars[0].progress, frame.cars[0].lane, cx, cy, rx, ry);
    ctx.strokeStyle = "rgba(255,255,255,0.25)";
    ctx.lineWidth = 1;
    for (let i = 0; i < 5; i++) {
      const a = p.angle + Math.PI + (i - 2) * 0.08;
      ctx.beginPath();
      ctx.moveTo(p.x - Math.cos(a) * 12, p.y - Math.sin(a) * 12);
      ctx.lineTo(p.x - Math.cos(a) * (22 + frame.cars[0].speed * 4), p.y - Math.sin(a) * (22 + frame.cars[0].speed * 4));
      ctx.stroke();
    }
  }

  // Cars back-to-front by screen y roughly via progress
  if (frame) {
    const idxs = [...Array(GRID_SIZE).keys()].sort(
      (a, b) => frame.cars[a].progress - frame.cars[b].progress,
    );
    for (const i of idxs) {
      const car = frame.cars[i];
      const pos = trackPoint(car.progress, car.lane, cx, cy, rx, ry);
      const color = i === 0 ? team.primary : AI_COLORS[(i - 1) % AI_COLORS.length];
      const accent = i === 0 ? team.secondary : "#111";
      drawCar(ctx, pos.x, pos.y, pos.angle, color, accent, i === 0);
    }
  }

  ctx.restore();

  // HUD
  if (frame) {
    drawHud(ctx, w, h, frame, team, now);
  }
}

function drawGrandstand(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = "#6b7280";
  ctx.fillRect(x, y, w, h);
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < Math.floor(w / 6); col++) {
      ctx.fillStyle = (row + col) % 2 === 0 ? "#ef4444" : "#f8fafc";
      ctx.fillRect(x + 3 + col * 6, y + 4 + row * 8, 4, 5);
    }
  }
  ctx.fillStyle = "#374151";
  ctx.fillRect(x - 2, y - 6, w + 4, 6);
}

function drawKerbs(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rox: number,
  roy: number,
  rix: number,
  riy: number,
) {
  const segs = 48;
  for (let i = 0; i < segs; i++) {
    const a0 = (i / segs) * Math.PI * 2;
    const a1 = ((i + 1) / segs) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a0) * rox, cy + Math.sin(a0) * roy);
    ctx.lineTo(cx + Math.cos(a1) * rox, cy + Math.sin(a1) * roy);
    ctx.lineTo(cx + Math.cos(a1) * rix, cy + Math.sin(a1) * riy);
    ctx.lineTo(cx + Math.cos(a0) * rix, cy + Math.sin(a0) * riy);
    ctx.closePath();
    ctx.fillStyle = i % 2 === 0 ? "#e11d48" : "#f8fafc";
    ctx.fill();
  }
}

function drawCheckered(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const size = 5;
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 2; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? "#111" : "#f8fafc";
      ctx.fillRect(-4 + c * size, -20 + r * size, size, size);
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
  // wheels
  ctx.fillStyle = "#111";
  ctx.fillRect(-7, -5, 4, 3);
  ctx.fillRect(3, -5, 4, 3);
  ctx.fillRect(-7, 2, 4, 3);
  ctx.fillRect(3, 2, 4, 3);
  // body
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.moveTo(10, 0);
  ctx.lineTo(2, -4);
  ctx.lineTo(-8, -3.5);
  ctx.lineTo(-10, 0);
  ctx.lineTo(-8, 3.5);
  ctx.lineTo(2, 4);
  ctx.closePath();
  ctx.fill();
  // nose
  ctx.fillStyle = accent;
  ctx.fillRect(6, -1.5, 5, 3);
  // halo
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

function drawHud(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame: RaceFrame,
  team: Team,
  now: number,
) {
  const place = frame.playerPlace;
  const lap = progressToLap(frame.cars[0].progress);

  ctx.fillStyle = "rgba(15,23,42,0.72)";
  ctx.fillRect(12, 12, 118, 64);
  ctx.fillStyle = "#f8fafc";
  ctx.font = "bold 28px 'Barlow Condensed', sans-serif";
  ctx.fillText(`P${place}`, 22, 42);
  ctx.font = "14px 'Barlow Condensed', sans-serif";
  ctx.fillStyle = "#94a3b8";
  ctx.fillText(`LAP ${lap}/${LAPS}`, 22, 62);
  ctx.fillStyle = team.primary;
  ctx.fillText(team.short, 78, 62);

  // Mini standings
  ctx.fillStyle = "rgba(15,23,42,0.72)";
  ctx.fillRect(w - 132, 12, 120, 148);
  ctx.fillStyle = "#e2e8f0";
  ctx.font = "12px 'Barlow Condensed', sans-serif";
  ctx.fillText("STANDINGS", w - 120, 30);
  frame.order.slice(0, 8).forEach((idx, i) => {
    const y = 48 + i * 14;
    const label = idx === 0 ? team.short : `AI${idx}`;
    ctx.fillStyle = idx === 0 ? team.primary : "#94a3b8";
    ctx.fillText(`P${i + 1}  ${label}`, w - 120, y);
  });

  // Speed
  ctx.fillStyle = "rgba(15,23,42,0.72)";
  ctx.fillRect(12, h - 48, 90, 36);
  ctx.fillStyle = "#f8fafc";
  ctx.font = "bold 18px 'Barlow Condensed', sans-serif";
  ctx.fillText(`${frame.cars[0].speed * 48} km/h`, 20, h - 24);

  if (frame.done) {
    const pulse = 0.7 + Math.sin(now / 200) * 0.3;
    ctx.fillStyle = `rgba(15,23,42,${0.55 * pulse})`;
    ctx.fillRect(0, h / 2 - 40, w, 80);
    ctx.fillStyle = "#f8fafc";
    ctx.font = "bold 36px 'Barlow Condensed', sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(place === 1 ? "CHECKERED — P1" : `FINISHED — P${place}`, w / 2, h / 2 + 12);
    ctx.textAlign = "start";
  }

  void TRACK_LEN;
  void teamById;
}

