"use client";

import { useEffect, useRef } from "react";
import { rivalTeam, teamById, type Team } from "../lib/teams";
import { buildGrid, type GridCar } from "../lib/rank";

export type LightsPhase = "armed" | "lights" | "racing" | "done";

type Props = {
  seed: bigint | number;
  teamId: number;
  phase: LightsPhase;
  litCount: number; // 0..5 while arming lights
  lightsOut: boolean;
  reactionMs: number | null;
  jumped: boolean;
  raceProgress: number; // 0..1 eased race animation
  onLaunch: () => void;
};

const W = 960;
const H = 540;

function easeOutCubic(t: number) {
  return 1 - Math.pow(1 - t, 3);
}

function drawCar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  team: Team,
  scale: number,
  smoke: number,
  blur: number,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.scale(scale, scale);

  if (blur > 0.05) {
    ctx.globalAlpha = 0.25;
    for (let i = 1; i <= 3; i++) {
      ctx.fillStyle = team.primary;
      ctx.beginPath();
      ctx.ellipse(-18 * i * blur, 0, 22, 8, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  if (smoke > 0.02) {
    ctx.globalAlpha = smoke * 0.55;
    ctx.fillStyle = "#c8c8c8";
    for (let i = 0; i < 4; i++) {
      const sx = -28 - i * 10 - smoke * 20;
      const sy = (i % 2 === 0 ? -8 : 8) * smoke;
      ctx.beginPath();
      ctx.ellipse(sx, sy, 10 + smoke * 8, 6 + smoke * 4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  // tires
  ctx.fillStyle = "#111";
  ctx.fillRect(-22, -16, 12, 7);
  ctx.fillRect(6, -16, 12, 7);
  ctx.fillRect(-22, 9, 12, 7);
  ctx.fillRect(6, 9, 12, 7);

  // sidepods / body
  const grad = ctx.createLinearGradient(-30, 0, 34, 0);
  grad.addColorStop(0, team.accent);
  grad.addColorStop(0.35, team.primary);
  grad.addColorStop(0.7, team.primary);
  grad.addColorStop(1, team.secondary);
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(-28, -10);
  ctx.lineTo(18, -11);
  ctx.quadraticCurveTo(34, -4, 34, 0);
  ctx.quadraticCurveTo(34, 4, 18, 11);
  ctx.lineTo(-28, 10);
  ctx.quadraticCurveTo(-34, 0, -28, -10);
  ctx.closePath();
  ctx.fill();

  // nose
  ctx.fillStyle = team.primary;
  ctx.beginPath();
  ctx.moveTo(18, -5);
  ctx.lineTo(40, -2);
  ctx.lineTo(40, 2);
  ctx.lineTo(18, 5);
  ctx.closePath();
  ctx.fill();

  // front wing
  ctx.fillStyle = team.secondary;
  ctx.fillRect(36, -14, 6, 28);
  ctx.fillStyle = team.accent;
  ctx.fillRect(34, -16, 10, 3);
  ctx.fillRect(34, 13, 10, 3);

  // rear wing
  ctx.fillStyle = team.secondary;
  ctx.fillRect(-34, -14, 5, 28);
  ctx.fillStyle = team.primary;
  ctx.fillRect(-36, -16, 9, 3);
  ctx.fillRect(-36, 13, 9, 3);

  // halo + cockpit
  ctx.fillStyle = "#0a0a0a";
  ctx.beginPath();
  ctx.ellipse(2, 0, 10, 7, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#d0d0d0";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(2, 0, 9, Math.PI * 0.15, Math.PI * 0.85);
  ctx.stroke();

  // number plate stripe
  ctx.fillStyle = team.secondary;
  ctx.globalAlpha = 0.85;
  ctx.fillRect(-8, -3, 18, 6);
  ctx.globalAlpha = 1;

  ctx.restore();
}

function drawGrandstand(ctx: CanvasRenderingContext2D) {
  const g = ctx.createLinearGradient(0, 0, 0, 110);
  g.addColorStop(0, "#1a1d24");
  g.addColorStop(1, "#0d1016");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, 110);

  // crowd speckles
  for (let i = 0; i < 220; i++) {
    const x = (i * 47) % W;
    const y = 12 + ((i * 19) % 70);
    ctx.fillStyle = i % 5 === 0 ? "#e10600" : i % 3 === 0 ? "#f5f5f5" : "#3a4250";
    ctx.fillRect(x, y, 3, 4);
  }

  // roof
  ctx.fillStyle = "#0a0c10";
  ctx.fillRect(0, 0, W, 18);
  ctx.fillStyle = "#e10600";
  ctx.fillRect(0, 16, W, 3);
}

function drawGantry(ctx: CanvasRenderingContext2D, litCount: number, lightsOut: boolean, cx: number, cy: number) {
  ctx.save();
  ctx.translate(cx, cy);

  // pole + beam
  ctx.fillStyle = "#2a2e36";
  ctx.fillRect(-110, -8, 220, 14);
  ctx.fillRect(-6, 6, 12, 40);
  ctx.fillStyle = "#111";
  ctx.fillRect(-100, -42, 200, 36);

  for (let i = 0; i < 5; i++) {
    const lx = -72 + i * 36;
    const on = !lightsOut && i < litCount;
    ctx.beginPath();
    ctx.arc(lx, -24, 12, 0, Math.PI * 2);
    if (on) {
      const glow = ctx.createRadialGradient(lx, -24, 2, lx, -24, 18);
      glow.addColorStop(0, "#ff6b6b");
      glow.addColorStop(0.4, "#e10600");
      glow.addColorStop(1, "rgba(225,6,0,0)");
      ctx.fillStyle = glow;
      ctx.fill();
      ctx.fillStyle = "#ff2a2a";
      ctx.beginPath();
      ctx.arc(lx, -24, 8, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = "#3a1010";
      ctx.fill();
      ctx.fillStyle = "#1a0808";
      ctx.beginPath();
      ctx.arc(lx, -24, 8, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

function drawTrack(ctx: CanvasRenderingContext2D) {
  // asphalt strip
  const top = 160;
  const bot = 480;
  ctx.fillStyle = "#2b3038";
  ctx.fillRect(0, top, W, bot - top);

  // lane lines
  ctx.strokeStyle = "rgba(255,255,255,0.08)";
  ctx.lineWidth = 1;
  for (let i = 1; i < 10; i++) {
    const y = top + ((bot - top) * i) / 10;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(W, y);
    ctx.stroke();
  }

  // start grid boxes
  ctx.strokeStyle = "rgba(255,255,255,0.35)";
  ctx.lineWidth = 2;
  for (let i = 0; i < 10; i++) {
    const y = top + 18 + i * 30;
    ctx.strokeRect(70, y, 70, 22);
  }

  // finish chequer
  const fx = W - 90;
  for (let row = 0; row < 16; row++) {
    for (let col = 0; col < 4; col++) {
      ctx.fillStyle = (row + col) % 2 === 0 ? "#f5f5f5" : "#111";
      ctx.fillRect(fx + col * 12, top + row * 20, 12, 20);
    }
  }

  // red runoff / kerb
  ctx.fillStyle = "#e10600";
  ctx.fillRect(0, top - 6, W, 6);
  ctx.fillRect(0, bot, W, 6);
  ctx.fillStyle = "#f5f5f5";
  for (let x = 0; x < W; x += 24) {
    ctx.fillRect(x, top - 6, 12, 6);
    ctx.fillRect(x, bot, 12, 6);
  }
}

export default function LightsRace({
  seed,
  teamId,
  phase,
  litCount,
  lightsOut,
  reactionMs,
  jumped,
  raceProgress,
  onLaunch,
}: Props) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, W, H);

    // backdrop
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, "#12151c");
    sky.addColorStop(0.35, "#1a1f28");
    sky.addColorStop(1, "#0b0d12");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    drawGrandstand(ctx);
    drawTrack(ctx);

    const gantryX = 180;
    const gantryY = 130;
    drawGantry(ctx, litCount, lightsOut || phase === "racing" || phase === "done", gantryX, gantryY);

    const player = teamById(teamId);
    const grid: GridCar[] =
      reactionMs !== null || jumped
        ? buildGrid(seed, reactionMs ?? 0, jumped)
        : Array.from({ length: 10 }, (_, i) => ({
            index: i,
            reactionMs: 0,
            jumped: false,
            place: i + 1,
            points: 0,
            isPlayer: i === 0,
          }));

    // Start positions (lane order by grid index, not place)
    const byIndex = [...grid].sort((a, b) => a.index - b.index);
    const raceT = phase === "racing" || phase === "done" ? easeOutCubic(Math.min(1, raceProgress)) : 0;

    for (let lane = 0; lane < 10; lane++) {
      const car = byIndex[lane]!;
      const team: Team = car.isPlayer ? player : rivalTeam(teamId, car.index);
      const startX = 105;
      const finishX = W - 120;
      // slower reaction → later launch → less progress for same raceT
      let launch = 0;
      if (phase === "racing" || phase === "done") {
        // Stagger launch by reaction; keep field spread through most of the drag.
        const reactDelay = car.jumped ? 0.55 : Math.min(0.45, (car.reactionMs || 200) / 1200);
        const local = (raceT - reactDelay) / Math.max(0.2, 1 - reactDelay);
        launch = easeOutCubic(Math.min(1, Math.max(0, local)));
        if (car.jumped) launch *= 0.42;
      }
      const x = startX + (finishX - startX) * launch;
      const y = 178 + lane * 30;
      const smoke = phase === "racing" && launch > 0.02 && launch < 0.35 ? 1 - launch / 0.35 : 0;
      const blur = phase === "racing" ? launch * 0.7 : 0;
      drawCar(ctx, x, y, 0, team, 0.85, smoke, blur);

      if (car.isPlayer) {
        ctx.fillStyle = "#fff";
        ctx.font = "bold 11px Titillium Web, sans-serif";
        ctx.fillText("YOU", x - 12, y - 22);
      }
    }

    // overlay prompts
    ctx.fillStyle = "rgba(0,0,0,0.45)";
    if (phase === "armed" || phase === "lights") {
      ctx.fillRect(W / 2 - 200, H - 56, 400, 40);
      ctx.fillStyle = "#fff";
      ctx.font = "600 16px Titillium Web, sans-serif";
      ctx.textAlign = "center";
      ctx.fillText(
        lightsOut ? "LIGHTS OUT — LAUNCH!" : "Wait for lights out… Space / click / tap",
        W / 2,
        H - 30,
      );
      ctx.textAlign = "left";
    }
  }, [seed, teamId, phase, litCount, lightsOut, reactionMs, jumped, raceProgress]);

  return (
    <canvas
      ref={ref}
      width={W}
      height={H}
      className="race-canvas"
      onClick={onLaunch}
      onTouchStart={(e) => {
        e.preventDefault();
        onLaunch();
      }}
      role="img"
      aria-label="F1 lights out race"
    />
  );
}
