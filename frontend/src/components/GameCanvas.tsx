"use client";

import { useEffect, useRef } from "react";
import { rivalTeam, type Team } from "@/lib/teams";
import {
  GRID_SIZE,
  TRACK_LEN,
  createRace,
  type RaceFrame,
} from "@/lib/sim";
import { WORLD_H, WORLD_W, poseAt, sampleCenter } from "@/lib/track";
import { playSkid, setEngineSpeed, startEngine, stopEngine } from "@/lib/sound";

export type StartInfo = { reactionMs: number; jumped: boolean };

type Props = {
  seed: string;
  team: Team;
  armed: boolean;
  onFrame?: (frame: RaceFrame, log: number[]) => void;
  onFinish?: (frame: RaceFrame, log: number[]) => void;
  onStartInfo?: (info: StartInfo) => void;
  /** steer 0 left 1 center 2 right */
  heldSteer?: number;
  /** throttle 0 brake 1 coast 2 accel */
  heldThrottle?: number;
};

type Phase = "lights" | "racing" | "done";

const VIEW_SCALE = 3.6; // tight follow — cars readable

export default function GameCanvas({
  seed,
  team,
  armed,
  onFrame,
  onFinish,
  onStartInfo,
  heldSteer = 1,
  heldThrottle = 1,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const keys = useRef({ left: false, right: false, up: false, down: false });
  const raceRef = useRef<ReturnType<typeof createRace> | null>(null);
  const frameRef = useRef<RaceFrame | null>(null);
  const cam = useRef({ x: WORLD_W / 2, y: WORLD_H / 2 });
  const phase = useRef<Phase>("lights");
  const lightsOn = useRef(0);
  const lightsOutAt = useRef(0);
  const reactionMs = useRef(200);
  const jumped = useRef(false);
  const launchArmed = useRef(false);
  const lastSkid = useRef(0);
  const tickAcc = useRef(0);
  const startLogged = useRef(false);
  const heldSteerRef = useRef(heldSteer);
  const heldThrottleRef = useRef(heldThrottle);
  heldSteerRef.current = heldSteer;
  heldThrottleRef.current = heldThrottle;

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
    tickAcc.current = 0;
    stopEngine();
  }, [seed, armed]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;

    let raf = 0;
    let last = performance.now();
    let lightTimer = 0;

    const resize = () => {
      const parent = canvas.parentElement;
      const w = parent?.clientWidth || 720;
      const h = Math.min(520, Math.max(400, Math.floor(w * 0.62)));
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;
    };
    resize();
    window.addEventListener("resize", resize);

    const readControls = () => {
      let steer = heldSteerRef.current;
      let throttle = heldThrottleRef.current;
      if (keys.current.left) steer = 0;
      else if (keys.current.right) steer = 2;
      else if (heldSteerRef.current === 1) steer = 1;
      if (keys.current.up) throttle = 2;
      else if (keys.current.down) throttle = 0;
      else if (heldThrottleRef.current === 1) throttle = 1;
      return { steer, throttle };
    };

    const wantsLaunch = () => keys.current.up || heldThrottleRef.current === 2;

    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;

      if (armed && phase.current === "lights") {
        lightTimer += dt;
        if (lightsOn.current < 5 && lightTimer > 0.75) {
          lightsOn.current += 1;
          lightTimer = 0;
        }
        if (lightsOn.current === 5 && lightsOutAt.current === 0) {
          lightsOutAt.current = now + (0.25 + Math.random() * 2.2) * 1000;
        }
        if (lightsOn.current > 0 && lightsOutAt.current && now < lightsOutAt.current && wantsLaunch()) {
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
          lightsOn.current = 0;
          launchArmed.current = true;
        }
        if (launchArmed.current && phase.current === "lights" && wantsLaunch()) {
          let r = Math.round(now - lightsOutAt.current);
          if (r < 100) r = 100;
          if (r > 8000) r = 8000;
          reactionMs.current = r;
          phase.current = "racing";
          raceRef.current = createRace(seed, r);
          frameRef.current = raceRef.current.snapshot();
          startEngine();
          if (!startLogged.current) {
            startLogged.current = true;
            onStartInfo?.({ reactionMs: r, jumped: false });
          }
        }
      }

      if (armed && phase.current === "racing" && raceRef.current) {
        tickAcc.current += dt * 20; // 20 Hz fixed step feel
        while (tickAcc.current >= 1 && phase.current === "racing") {
          tickAcc.current -= 1;
          const prevLat = frameRef.current?.cars[0].lat ?? 0;
          const { steer, throttle } = readControls();
          const frame = raceRef.current.step(steer, throttle);
          frameRef.current = frame;
          setEngineSpeed(frame.cars[0].spd / 7);
          if (Math.abs(frame.cars[0].lat - prevLat) > 6 && now - lastSkid.current > 200) {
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
      const focus = frame
        ? poseAt(frame.cars[0].s, frame.cars[0].lat, frame.cars[0].hdg)
        : poseAt(0, 0, 0);
      cam.current.x += (focus.x - cam.current.x) * Math.min(1, dt * 5);
      cam.current.y += (focus.y - cam.current.y) * Math.min(1, dt * 5);

      drawWorld(ctx, w, h, cam.current, frame, team, {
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
  }, [armed, seed, team, onFrame, onFinish, onStartInfo]);

  return <canvas ref={canvasRef} className="race-canvas" aria-label="Race track" />;
}

type LightState = {
  lightsOn: number;
  phase: Phase;
  reactionMs: number;
  jumped: boolean;
  armed: boolean;
};

function drawWorld(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  cam: { x: number; y: number },
  frame: RaceFrame | null,
  team: Team,
  lights: LightState,
) {
  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.clearRect(0, 0, w, h);

  // Camera: center on player, zoomed
  ctx.translate(w / 2, h / 2);
  ctx.scale(VIEW_SCALE, VIEW_SCALE);
  ctx.translate(-cam.x, -cam.y);

  // Textured grass tiles
  const tile = 16;
  const x0 = Math.floor((cam.x - w / VIEW_SCALE) / tile) * tile - tile;
  const y0 = Math.floor((cam.y - h / VIEW_SCALE) / tile) * tile - tile;
  const x1 = cam.x + w / VIEW_SCALE + tile;
  const y1 = cam.y + h / VIEW_SCALE + tile;
  for (let y = y0; y < y1; y += tile) {
    for (let x = x0; x < x1; x += tile) {
      const n = (x * 13 + y * 7) & 7;
      ctx.fillStyle = n === 0 ? "#2f7a32" : n === 1 ? "#3a8f3c" : n === 2 ? "#277028" : "#348534";
      ctx.fillRect(x, y, tile, tile);
      if (n === 3) {
        ctx.fillStyle = "#c9e86a";
        ctx.fillRect(x + 4, y + 6, 2, 2);
      }
      if (n === 5) {
        ctx.fillStyle = "#1f5c22";
        ctx.fillRect(x + 10, y + 3, 3, 2);
      }
    }
  }

  // River
  ctx.fillStyle = "#2a6f9e";
  ctx.fillRect(250, 300, 90, 18);
  ctx.fillStyle = "#3f8fc4";
  ctx.fillRect(250, 304, 90, 6);
  // Bridge
  ctx.fillStyle = "#6b4f2a";
  ctx.fillRect(278, 292, 34, 34);
  ctx.fillStyle = "#8b6914";
  ctx.fillRect(282, 296, 26, 26);

  // Grandstand
  drawGrandstand(ctx, 400, 40);

  const center = sampleCenter(140);
  drawTireWalls(ctx, center, 38);
  drawAsphaltRibbon(ctx, center, 34);
  drawKerbs(ctx, center, 34);
  drawEdge(ctx, center, 33);

  // Trees with shadow
  const trees = [
    [40, 80],
    [600, 100],
    [560, 400],
    [60, 360],
    [300, 40],
    [500, 480],
    [200, 480],
  ];
  for (const [tx, ty] of trees) drawPalm(ctx, tx, ty);

  // Start/finish
  const sf = poseAt(0, 0, 0);
  drawCheckered(ctx, sf.x, sf.y, sf.angle);

  // Cars
  if (frame) {
    const idxs = [...Array(GRID_SIZE).keys()].sort((a, b) => frame.cars[a].s - frame.cars[b].s);
    for (const i of idxs) {
      const c = frame.cars[i];
      const p = poseAt(c.s, c.lat, c.hdg);
      const liver = i === 0 ? team : rivalTeam(team.id, i);
      drawCar(ctx, p.x, p.y, p.angle, liver.primary, liver.secondary, i === 0);
    }
  } else {
    for (let i = 0; i < GRID_SIZE; i++) {
      const p = poseAt(Math.max(0, -i * 14), ((i % 3) - 1) * 12, 0);
      const liver = i === 0 ? team : rivalTeam(team.id, i);
      drawCar(ctx, p.x, p.y, p.angle, liver.primary, liver.secondary, i === 0);
    }
  }

  ctx.restore();

  // Minimap (screen space)
  drawMinimap(ctx, w, h, frame, team);
  drawStartLights(ctx, w, lights);
  if (lights.armed && lights.phase === "lights") {
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    ctx.fillRect(0, h - 36, w, 36);
    ctx.fillStyle = "#fff";
    ctx.font = "16px VT323, monospace";
    ctx.textAlign = "center";
    ctx.fillText("WAIT FOR LIGHTS OUT — then hold Accel", w / 2, h - 14);
    ctx.textAlign = "start";
  }
}

function drawAsphaltRibbon(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], half: number) {
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.strokeStyle = "#3a3f48";
  ctx.lineWidth = half * 2;
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.closePath();
  ctx.stroke();
  // texture dashes
  ctx.strokeStyle = "#2e333b";
  ctx.lineWidth = half * 2 - 8;
  ctx.stroke();
  ctx.setLineDash([6, 10]);
  ctx.strokeStyle = "rgba(255,255,255,0.2)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawEdge(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], half: number) {
  ctx.strokeStyle = "#f0f0f0";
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

function drawKerbs(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], half: number) {
  const idxs = [25, 26, 27, 28, 45, 46, 47, 55, 56, 57, 70, 71, 72, 90, 91];
  for (const idx of idxs) {
    if (idx >= pts.length - 1) continue;
    const a = pts[idx];
    const b = pts[idx + 1];
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    for (let s = 0; s < 5; s++) {
      const t = s / 5;
      const x = a.x + (b.x - a.x) * t;
      const y = a.y + (b.y - a.y) * t;
      for (const side of [-1, 1]) {
        const ox = Math.cos(ang + Math.PI / 2) * (half + 3) * side;
        const oy = Math.sin(ang + Math.PI / 2) * (half + 3) * side;
        ctx.fillStyle = s % 2 === 0 ? "#e10600" : "#f8fafc";
        ctx.fillRect(Math.round(x + ox - 3), Math.round(y + oy - 2), 6, 4);
      }
    }
  }
}

function drawTireWalls(ctx: CanvasRenderingContext2D, pts: { x: number; y: number }[], half: number) {
  for (let i = 0; i < pts.length; i += 4) {
    const a = pts[i];
    const b = pts[Math.min(i + 1, pts.length - 1)];
    const ang = Math.atan2(b.y - a.y, b.x - a.x);
    for (const side of [-1, 1]) {
      const x = a.x + Math.cos(ang + Math.PI / 2) * (half + 12) * side;
      const y = a.y + Math.sin(ang + Math.PI / 2) * (half + 12) * side;
      drawTireStack(ctx, x, y);
    }
  }
}

function drawTireStack(ctx: CanvasRenderingContext2D, x: number, y: number) {
  const cols = ["#1a1a1a", "#e10600", "#f5f5f5"];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const px = Math.round(x + col * 7 - 7);
      const py = Math.round(y - row * 6);
      ctx.fillStyle = cols[(row + col) % 3];
      ctx.beginPath();
      ctx.arc(px, py, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#333";
      ctx.beginPath();
      ctx.arc(px, py, 2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawPalm(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.fillStyle = "rgba(0,0,0,0.25)";
  ctx.beginPath();
  ctx.ellipse(x + 4, y + 6, 10, 4, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#6b4420";
  ctx.fillRect(x - 2, y - 20, 4, 26);
  ctx.fillStyle = "#1f8a3a";
  for (let i = 0; i < 6; i++) {
    const a = -Math.PI / 2 + (i - 2.5) * 0.4;
    ctx.beginPath();
    ctx.moveTo(x, y - 20);
    ctx.lineTo(x + Math.cos(a) * 18, y - 20 + Math.sin(a) * 12);
    ctx.lineWidth = 4;
    ctx.strokeStyle = "#1f8a3a";
    ctx.stroke();
  }
}

function drawGrandstand(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.fillStyle = "#5a6170";
  ctx.fillRect(x, y, 120, 36);
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 14; c++) {
      ctx.fillStyle = (r + c) % 2 ? "#e10600" : "#f8fafc";
      ctx.fillRect(x + 4 + c * 8, y + 4 + r * 10, 6, 7);
    }
  }
  ctx.fillStyle = "#333";
  ctx.fillRect(x - 2, y - 6, 124, 6);
}

function drawCheckered(ctx: CanvasRenderingContext2D, x: number, y: number, angle: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  for (let r = 0; r < 6; r++) {
    for (let c = 0; c < 2; c++) {
      ctx.fillStyle = (r + c) % 2 ? "#111" : "#fff";
      ctx.fillRect(-6 + c * 6, -28 + r * 6, 6, 6);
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
  ctx.translate(Math.round(x), Math.round(y));
  ctx.rotate(angle);
  // shadow
  ctx.fillStyle = "rgba(0,0,0,0.3)";
  ctx.fillRect(-8, 4, 18, 4);
  // wheels
  ctx.fillStyle = "#111";
  ctx.fillRect(-12, -10, 7, 5);
  ctx.fillRect(6, -10, 7, 5);
  ctx.fillRect(-12, 5, 7, 5);
  ctx.fillRect(6, 5, 7, 5);
  // body (chunky)
  ctx.fillStyle = color;
  ctx.fillRect(-13, -7, 26, 14);
  ctx.fillStyle = accent;
  ctx.fillRect(7, -4, 10, 8);
  ctx.fillStyle = "#cbd5e1";
  ctx.fillRect(-4, -3, 7, 6);
  if (player) {
    ctx.strokeStyle = "#ffe066";
    ctx.lineWidth = 2;
    ctx.strokeRect(-15, -12, 30, 24);
  }
  ctx.restore();
}

function drawMinimap(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  frame: RaceFrame | null,
  team: Team,
) {
  const mw = 110;
  const mh = 88;
  const mx = w - mw - 12;
  const my = h - mh - 12;
  ctx.fillStyle = "rgba(8,12,10,0.82)";
  ctx.fillRect(mx, my, mw, mh);
  ctx.strokeStyle = "#e10600";
  ctx.strokeRect(mx, my, mw, mh);
  const sx = mw / WORLD_W;
  const sy = mh / WORLD_H;
  const center = sampleCenter(60);
  ctx.strokeStyle = "#666";
  ctx.lineWidth = 2;
  ctx.beginPath();
  center.forEach((p, i) => {
    const x = mx + p.x * sx;
    const y = my + p.y * sy;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
  if (frame) {
    frame.cars.forEach((c, i) => {
      const p = poseAt(c.s, c.lat, c.hdg);
      ctx.fillStyle = i === 0 ? team.primary : "#aaa";
      ctx.fillRect(mx + p.x * sx - 2, my + p.y * sy - 2, 4, 4);
    });
  }
}

function drawStartLights(ctx: CanvasRenderingContext2D, w: number, lights: LightState) {
  if (!lights.armed || lights.phase === "done") return;
  if (lights.phase === "racing" && lights.lightsOn === 0) return;
  const bw = 200;
  const x = (w - bw) / 2;
  const y = 16;
  ctx.fillStyle = "rgba(10,10,12,0.9)";
  ctx.fillRect(x, y, bw, 40);
  for (let i = 0; i < 5; i++) {
    ctx.beginPath();
    ctx.arc(x + 24 + i * 38, y + 20, 11, 0, Math.PI * 2);
    ctx.fillStyle = i < lights.lightsOn ? "#e10600" : "#222";
    ctx.fill();
  }
}
