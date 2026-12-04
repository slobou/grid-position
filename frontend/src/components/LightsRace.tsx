"use client";

import { useEffect, useRef } from "react";
import { rivalTeam, teamById, type Team } from "../lib/teams";
import { JUMP_RANK_MS, buildGrid, type GridCar } from "../lib/rank";
import { getPixelCar, PIXEL_CAR_H, PIXEL_CAR_W } from "../lib/pixelCars";

export type LightsPhase = "armed" | "lights" | "racing" | "done";

type Props = {
  seed: bigint | number;
  teamId: number;
  phase: LightsPhase;
  litCount: number;
  lightsOut: boolean;
  reactionMs: number | null;
  jumped: boolean;
  raceProgress: number;
  flash: number; // 0..1 lights-out flash
  onLaunch: () => void;
};

const W = 960;
const H = 540;
const START_X = 118;
const FINISH_X = W - 108;
const LANE_TOP = 168;
const LANE_H = 32;

function easeOutCubic(t: number) {
  return 1 - Math.pow(1 - t, 3);
}

function effectiveMs(car: GridCar): number {
  if (car.jumped) return JUMP_RANK_MS;
  return car.reactionMs || JUMP_RANK_MS;
}

function finalX(car: GridCar, leaderMs: number): number {
  const gap = Math.min(210, Math.max(0, (effectiveMs(car) - leaderMs) * 0.32));
  return FINISH_X - gap - (car.place - 1) * 14;
}

function drawGrandstand(ctx: CanvasRenderingContext2D) {
  const roof = ctx.createLinearGradient(0, 0, 0, 28);
  roof.addColorStop(0, "#1c222c");
  roof.addColorStop(1, "#0a0d12");
  ctx.fillStyle = roof;
  ctx.fillRect(0, 0, W, 28);
  ctx.fillStyle = "#e10600";
  ctx.fillRect(0, 26, W, 3);

  for (let tier = 0; tier < 4; tier++) {
    const y = 30 + tier * 18;
    const shade = 28 + tier * 8;
    ctx.fillStyle = `rgb(${shade},${shade + 4},${shade + 10})`;
    ctx.fillRect(0, y, W, 18);
    ctx.fillStyle = `rgba(0,0,0,${0.15 + tier * 0.05})`;
    for (let x = 8; x < W; x += 14) {
      ctx.fillRect(x, y + 4, 10, 3);
      ctx.fillRect(x, y + 11, 10, 3);
    }
    for (let x = 6; x < W - 6; x += 7) {
      const h = 5 + ((x * 13 + tier * 17) % 5);
      if ((x + tier) % 9 === 0) ctx.fillStyle = "#e10600";
      else if ((x + tier) % 5 === 0) ctx.fillStyle = "#f0f0f0";
      else ctx.fillStyle = `rgb(${70 + ((x * 37) % 70)},${55 + ((x * 19) % 50)},${75 + ((x * 7) % 60)})`;
      ctx.fillRect(x, y + 18 - h - 2, 4, h);
    }
  }

  ctx.fillStyle = "rgba(180,200,220,0.08)";
  ctx.fillRect(0, 100, W, 14);
  const boards = [
    { c: "#e10600", t: "PURA VIDA" },
    { c: "#1e41ff", t: "STELLAR" },
    { c: "#ff8000", t: "OPPIA" },
    { c: "#00d2be", t: "TESTNET" },
    { c: "#00665e", t: "GRID" },
  ];
  const bw = W / boards.length;
  boards.forEach((b, i) => {
    ctx.fillStyle = b.c;
    ctx.fillRect(i * bw + 2, 104, bw - 4, 12);
    ctx.fillStyle = "#fff";
    ctx.font = "italic 700 9px Titillium Web, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(b.t, i * bw + bw / 2, 113);
  });
  ctx.textAlign = "left";
}

function drawGantry(
  ctx: CanvasRenderingContext2D,
  litCount: number,
  lightsOut: boolean,
  cx: number,
  cy: number,
  pulse: number,
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = "#3a424e";
  ctx.fillRect(-118, 8, 14, 48);
  ctx.fillRect(104, 8, 14, 48);
  const beam = ctx.createLinearGradient(0, -50, 0, 10);
  beam.addColorStop(0, "#4a5564");
  beam.addColorStop(1, "#1a1f28");
  ctx.fillStyle = beam;
  ctx.fillRect(-130, -12, 260, 22);
  ctx.fillStyle = "#0d1016";
  ctx.beginPath();
  ctx.roundRect(-108, -48, 216, 40, 6);
  ctx.fill();
  ctx.strokeStyle = "#5a6575";
  ctx.lineWidth = 2;
  ctx.stroke();

  for (let i = 0; i < 5; i++) {
    const lx = -72 + i * 36;
    const on = !lightsOut && i < litCount;
    ctx.fillStyle = "#2a1010";
    ctx.beginPath();
    ctx.arc(lx, -28, 14, 0, Math.PI * 2);
    ctx.fill();
    if (on) {
      const pulseR = 26 + pulse * 6;
      const glow = ctx.createRadialGradient(lx, -28, 2, lx, -28, pulseR);
      glow.addColorStop(0, "rgba(255,120,120,0.95)");
      glow.addColorStop(0.35, `rgba(225,6,0,${0.7 + pulse * 0.2})`);
      glow.addColorStop(1, "rgba(225,6,0,0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(lx, -28, pulseR, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ff2a2a";
      ctx.beginPath();
      ctx.arc(lx, -28, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,0.55)";
      ctx.beginPath();
      ctx.arc(lx - 3, -31, 3, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = "#1a0808";
      ctx.beginPath();
      ctx.arc(lx, -28, 9, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawTrack(ctx: CanvasRenderingContext2D) {
  const top = 148;
  const bot = 500;
  ctx.fillStyle = "#1a1e26";
  ctx.fillRect(0, top - 8, W, bot - top + 16);
  ctx.fillStyle = "#2c323c";
  ctx.fillRect(0, top, W, bot - top);
  for (let i = 0; i < 900; i++) {
    const x = (i * 97) % W;
    const y = top + ((i * 53) % (bot - top));
    ctx.fillStyle = i % 3 === 0 ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.05)";
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.fillStyle = "#c8ccd4";
  ctx.fillRect(0, top - 10, W, 6);
  ctx.fillStyle = "#e10600";
  for (let x = 0; x < W; x += 28) ctx.fillRect(x, top - 10, 14, 6);
  ctx.fillStyle = "#0a0a0a";
  ctx.fillRect(0, top - 14, W, 4);
  ctx.fillStyle = "#c8ccd4";
  ctx.fillRect(0, bot, W, 6);
  ctx.fillStyle = "#e10600";
  for (let x = 0; x < W; x += 28) ctx.fillRect(x, bot, 14, 6);

  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.lineWidth = 1;
  for (let i = 0; i < 10; i++) {
    const y = LANE_TOP + i * LANE_H;
    ctx.beginPath();
    ctx.moveTo(40, y);
    ctx.lineTo(W - 40, y);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(255,255,255,0.55)";
  ctx.lineWidth = 2;
  for (let i = 0; i < 10; i++) {
    const y = LANE_TOP + i * LANE_H - 12;
    ctx.strokeRect(70, y, 78, 24);
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(70, y, 18, 24);
  }
  ctx.fillStyle = "rgba(255,255,255,0.7)";
  ctx.fillRect(148, top + 4, 3, bot - top - 8);
  const fx = W - 86;
  for (let row = 0; row < 18; row++) {
    for (let col = 0; col < 5; col++) {
      ctx.fillStyle = (row + col) % 2 === 0 ? "#f5f5f5" : "#111";
      ctx.fillRect(fx + col * 11, top + row * 20, 11, 20);
    }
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
  flash,
  onLaunch,
}: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const pulseRef = useRef(0);

  useEffect(() => {
    let raf = 0;
    const loop = () => {
      pulseRef.current = (Math.sin(performance.now() / 220) + 1) / 2;
      const canvas = ref.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;

      const shake = flash > 0.05 ? (Math.random() - 0.5) * 6 * flash : 0;
      ctx.setTransform(1, 0, 0, 1, shake, shake * 0.4);
      ctx.clearRect(-10, -10, W + 20, H + 20);

      const sky = ctx.createLinearGradient(0, 0, 0, H);
      sky.addColorStop(0, "#141820");
      sky.addColorStop(0.4, "#1a1f28");
      sky.addColorStop(1, "#0b0d12");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, H);

      drawGrandstand(ctx);
      drawTrack(ctx);
      const pulse = phase === "lights" && !lightsOut && litCount > 0 ? pulseRef.current : 0;
      drawGantry(ctx, litCount, lightsOut || phase === "racing" || phase === "done", 200, 138, pulse);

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

      const byIndex = [...grid].sort((a, b) => a.index - b.index);
      const racing = phase === "racing" || phase === "done";
      const leaderMs = racing ? Math.min(...byIndex.map((c) => effectiveMs(c))) : 0;
      const t = racing ? easeOutCubic(Math.min(1, raceProgress)) : 0;

      const drawOrder = [...byIndex].sort((a, b) => b.place - a.place);
      for (const car of drawOrder) {
        const team: Team = car.isPlayer ? player : rivalTeam(teamId, car.index);
        const y = LANE_TOP + car.index * LANE_H;
        let x = START_X;
        if (racing) {
          const dest = finalX(car, leaderMs);
          const reactDelay = car.jumped ? 0.42 : Math.min(0.38, effectiveMs(car) / 1800);
          const local = Math.min(1, Math.max(0, (t - reactDelay) / Math.max(0.25, 1 - reactDelay)));
          x = START_X + (dest - START_X) * easeOutCubic(local);
        }

        const sprite = getPixelCar(team, car.isPlayer ? 4 : 3);
        const dw = sprite.width;
        const dh = sprite.height;
        // motion blur streaks (soft, not pixel)
        if (phase === "racing" && raceProgress > 0.05 && raceProgress < 0.85) {
          ctx.globalAlpha = 0.18;
          ctx.fillStyle = team.primary;
          for (let i = 1; i <= 3; i++) {
            ctx.fillRect(x - dw / 2 - i * 14, y - 4, 18, 8);
          }
          ctx.globalAlpha = 1;
        }
        if (car.isPlayer && racing) {
          ctx.shadowColor = "rgba(255,255,255,0.55)";
          ctx.shadowBlur = 12;
        }
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(sprite, Math.round(x - dw / 2), Math.round(y - dh / 2));
        ctx.imageSmoothingEnabled = true;
        ctx.shadowBlur = 0;

        if (car.isPlayer) {
          ctx.fillStyle = "#fff";
          ctx.font = "italic 800 12px Titillium Web, sans-serif";
          ctx.fillText("YOU", x - 14, y - dh / 2 - 8);
        }
      }

      if (flash > 0) {
        ctx.fillStyle = `rgba(255,255,255,${flash * 0.35})`;
        ctx.fillRect(0, 0, W, H);
        ctx.fillStyle = `rgba(225,6,0,${flash * 0.15})`;
        ctx.fillRect(0, 0, W, H);
      }

      if (phase === "armed" || phase === "lights") {
        ctx.fillStyle = "rgba(0,0,0,0.5)";
        ctx.fillRect(W / 2 - 220, H - 56, 440, 40);
        ctx.fillStyle = "#fff";
        ctx.font = "italic 700 16px Titillium Web, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(
          lightsOut ? "LIGHTS OUT — LAUNCH!" : "Wait for lights out… Space / click / tap",
          W / 2,
          H - 30,
        );
        ctx.textAlign = "left";
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      if (phase === "lights" || phase === "racing" || flash > 0.01) raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [seed, teamId, phase, litCount, lightsOut, reactionMs, jumped, raceProgress, flash]);

  return (
    <canvas
      ref={ref}
      width={W}
      height={H}
      className={`race-canvas${flash > 0.2 ? " shake" : ""}`}
      onClick={onLaunch}
      onTouchStart={(e) => {
        e.preventDefault();
        onLaunch();
      }}
      role="img"
      aria-label="F1 lights out race — press Space or tap to launch on lights out"
    />
  );
}

void PIXEL_CAR_W;
void PIXEL_CAR_H;
