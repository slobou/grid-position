"use client";

import { useEffect, useRef } from "react";
import { rivalTeam, teamById, type Team } from "../lib/teams";
import { JUMP_RANK_MS, buildGrid, type GridCar } from "../lib/rank";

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

/** Final nose-x so ranked gaps stay visible after freeze. */
function finalX(car: GridCar, leaderMs: number): number {
  const gap = Math.min(210, Math.max(0, (effectiveMs(car) - leaderMs) * 0.32));
  return FINISH_X - gap - (car.place - 1) * 14;
}

function drawCar(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  team: Team,
  scale: number,
  smoke: number,
  blur: number,
  highlight: boolean,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  // ground shadow
  ctx.fillStyle = "rgba(0,0,0,0.45)";
  ctx.beginPath();
  ctx.ellipse(2, 14, 34, 6, 0, 0, Math.PI * 2);
  ctx.fill();

  if (blur > 0.04) {
    ctx.globalAlpha = 0.22;
    for (let i = 1; i <= 4; i++) {
      const g = ctx.createLinearGradient(-40 - i * 14 * blur, 0, -10, 0);
      g.addColorStop(0, "transparent");
      g.addColorStop(1, team.primary);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(-16 * i * blur, 0, 20, 7, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  if (smoke > 0.02) {
    for (let i = 0; i < 5; i++) {
      ctx.globalAlpha = smoke * (0.5 - i * 0.07);
      ctx.fillStyle = i % 2 ? "#d8d8d8" : "#a8a8a8";
      ctx.beginPath();
      ctx.ellipse(-34 - i * 11 - smoke * 18, (i % 2 ? -7 : 7) * smoke, 11 + smoke * 7, 6 + smoke * 3, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  if (highlight) {
    ctx.shadowColor = "rgba(255,255,255,0.55)";
    ctx.shadowBlur = 16;
  }

  // rounded tires
  const tire = (tx: number, ty: number) => {
    ctx.fillStyle = "#0c0c0c";
    ctx.beginPath();
    ctx.roundRect(tx, ty, 13, 8, 3);
    ctx.fill();
    ctx.fillStyle = "#333";
    ctx.fillRect(tx + 3, ty + 2, 7, 4);
  };
  tire(-24, -17);
  tire(8, -17);
  tire(-24, 9);
  tire(8, 9);

  // rear wing + endplates
  ctx.fillStyle = team.secondary;
  ctx.fillRect(-38, -15, 6, 30);
  ctx.fillStyle = team.accent;
  ctx.fillRect(-40, -17, 10, 3);
  ctx.fillRect(-40, 14, 10, 3);
  ctx.fillStyle = team.primary;
  ctx.fillRect(-37, -4, 4, 8);

  // body / sidepods with shading
  const body = ctx.createLinearGradient(0, -12, 0, 12);
  body.addColorStop(0, team.secondary);
  body.addColorStop(0.35, team.primary);
  body.addColorStop(0.65, team.primary);
  body.addColorStop(1, team.accent);
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(-30, -9);
  ctx.bezierCurveTo(-34, -9, -36, -4, -36, 0);
  ctx.bezierCurveTo(-36, 4, -34, 9, -30, 9);
  ctx.lineTo(10, 10);
  ctx.bezierCurveTo(22, 10, 28, 5, 30, 0);
  ctx.bezierCurveTo(28, -5, 22, -10, 10, -10);
  ctx.closePath();
  ctx.fill();

  // livery stripe
  ctx.fillStyle = team.secondary;
  ctx.globalAlpha = 0.9;
  ctx.beginPath();
  ctx.moveTo(-28, -2);
  ctx.lineTo(26, -2);
  ctx.lineTo(28, 2);
  ctx.lineTo(-28, 2);
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;

  // tapered nose
  const nose = ctx.createLinearGradient(28, 0, 48, 0);
  nose.addColorStop(0, team.primary);
  nose.addColorStop(1, team.secondary);
  ctx.fillStyle = nose;
  ctx.beginPath();
  ctx.moveTo(26, -5);
  ctx.quadraticCurveTo(40, -3, 48, -1.2);
  ctx.lineTo(48, 1.2);
  ctx.quadraticCurveTo(40, 3, 26, 5);
  ctx.closePath();
  ctx.fill();

  // front wing + endplates
  ctx.fillStyle = team.secondary;
  ctx.fillRect(44, -16, 5, 32);
  ctx.fillStyle = team.accent;
  ctx.fillRect(42, -18, 9, 3);
  ctx.fillRect(42, 15, 9, 3);
  ctx.fillStyle = team.primary;
  ctx.fillRect(45, -3, 3, 6);

  // cockpit + halo
  ctx.shadowBlur = highlight ? 16 : 0;
  ctx.fillStyle = "#050505";
  ctx.beginPath();
  ctx.ellipse(4, 0, 9, 6.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = "#e8e8e8";
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.arc(4, 1, 8, Math.PI * 1.05, Math.PI * 1.95);
  ctx.stroke();
  // halo pillars
  ctx.strokeStyle = "#c0c0c0";
  ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(-2, 2);
  ctx.lineTo(4, -6);
  ctx.lineTo(10, 2);
  ctx.stroke();

  // highlight sheen
  ctx.globalAlpha = 0.22;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.ellipse(2, -6, 18, 3, -0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  ctx.shadowBlur = 0;
  ctx.restore();
}

function drawGrandstand(ctx: CanvasRenderingContext2D) {
  // roof canopy
  const roof = ctx.createLinearGradient(0, 0, 0, 28);
  roof.addColorStop(0, "#1c222c");
  roof.addColorStop(1, "#0a0d12");
  ctx.fillStyle = roof;
  ctx.fillRect(0, 0, W, 28);
  ctx.fillStyle = "#e10600";
  ctx.fillRect(0, 26, W, 3);

  // tiered seating
  for (let tier = 0; tier < 4; tier++) {
    const y = 30 + tier * 18;
    const shade = 28 + tier * 8;
    ctx.fillStyle = `rgb(${shade},${shade + 4},${shade + 10})`;
    ctx.fillRect(0, y, W, 18);
    // seat rows
    ctx.fillStyle = `rgba(0,0,0,${0.15 + tier * 0.05})`;
    for (let x = 8; x < W; x += 14) {
      ctx.fillRect(x, y + 4, 10, 3);
      ctx.fillRect(x, y + 11, 10, 3);
    }
    // crowd texture (people blobs, not random noise)
    for (let x = 6; x < W - 6; x += 7) {
      const h = 5 + ((x * 13 + tier * 17) % 5);
      const r = (x * 37 + tier * 91) % 255;
      const g = (x * 19 + tier * 41) % 180;
      const b = (x * 7 + tier * 13) % 200;
      if ((x + tier) % 9 === 0) {
        ctx.fillStyle = "#e10600";
      } else if ((x + tier) % 5 === 0) {
        ctx.fillStyle = "#f0f0f0";
      } else {
        ctx.fillStyle = `rgb(${60 + (r % 80)},${50 + (g % 60)},${70 + (b % 70)})`;
      }
      ctx.fillRect(x, y + 18 - h - 2, 4, h);
    }
  }

  // glass / fascia
  ctx.fillStyle = "rgba(180,200,220,0.08)";
  ctx.fillRect(0, 100, W, 14);

  // sponsor boards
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

function drawGantry(ctx: CanvasRenderingContext2D, litCount: number, lightsOut: boolean, cx: number, cy: number) {
  ctx.save();
  ctx.translate(cx, cy);

  // poles
  ctx.fillStyle = "#3a424e";
  ctx.fillRect(-118, 8, 14, 48);
  ctx.fillRect(104, 8, 14, 48);
  // crossbeam
  const beam = ctx.createLinearGradient(0, -50, 0, 10);
  beam.addColorStop(0, "#4a5564");
  beam.addColorStop(1, "#1a1f28");
  ctx.fillStyle = beam;
  ctx.fillRect(-130, -12, 260, 22);
  // light housing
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
    // bezel
    ctx.fillStyle = "#2a1010";
    ctx.beginPath();
    ctx.arc(lx, -28, 14, 0, Math.PI * 2);
    ctx.fill();
    if (on) {
      const glow = ctx.createRadialGradient(lx, -28, 2, lx, -28, 28);
      glow.addColorStop(0, "rgba(255,120,120,0.95)");
      glow.addColorStop(0.35, "rgba(225,6,0,0.75)");
      glow.addColorStop(1, "rgba(225,6,0,0)");
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(lx, -28, 28, 0, Math.PI * 2);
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

  // runoff
  ctx.fillStyle = "#1a1e26";
  ctx.fillRect(0, top - 8, W, bot - top + 16);

  // asphalt with noise texture
  ctx.fillStyle = "#2c323c";
  ctx.fillRect(0, top, W, bot - top);
  for (let i = 0; i < 900; i++) {
    const x = (i * 97) % W;
    const y = top + ((i * 53) % (bot - top));
    ctx.fillStyle = i % 3 === 0 ? "rgba(255,255,255,0.03)" : "rgba(0,0,0,0.05)";
    ctx.fillRect(x, y, 2, 2);
  }

  // pit wall / barrier
  ctx.fillStyle = "#c8ccd4";
  ctx.fillRect(0, top - 10, W, 6);
  ctx.fillStyle = "#e10600";
  for (let x = 0; x < W; x += 28) ctx.fillRect(x, top - 10, 14, 6);
  ctx.fillStyle = "#0a0a0a";
  ctx.fillRect(0, top - 14, W, 4);

  // bottom barrier
  ctx.fillStyle = "#c8ccd4";
  ctx.fillRect(0, bot, W, 6);
  ctx.fillStyle = "#e10600";
  for (let x = 0; x < W; x += 28) ctx.fillRect(x, bot, 14, 6);

  // lane guides (subtle)
  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.lineWidth = 1;
  for (let i = 0; i < 10; i++) {
    const y = LANE_TOP + i * LANE_H;
    ctx.beginPath();
    ctx.moveTo(40, y);
    ctx.lineTo(W - 40, y);
    ctx.stroke();
  }

  // grid slot boxes
  ctx.strokeStyle = "rgba(255,255,255,0.55)";
  ctx.lineWidth = 2;
  for (let i = 0; i < 10; i++) {
    const y = LANE_TOP + i * LANE_H - 12;
    ctx.strokeRect(70, y, 78, 24);
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.fillRect(70, y, 18, 24);
  }

  // start line
  ctx.fillStyle = "rgba(255,255,255,0.7)";
  ctx.fillRect(148, top + 4, 3, bot - top - 8);

  // finish chequer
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
  onLaunch,
}: Props) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, W, H);
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, "#141820");
    sky.addColorStop(0.4, "#1a1f28");
    sky.addColorStop(1, "#0b0d12");
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    drawGrandstand(ctx);
    drawTrack(ctx);
    drawGantry(ctx, litCount, lightsOut || phase === "racing" || phase === "done", 200, 138);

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
    const leaderMs = racing
      ? Math.min(...byIndex.map((c) => effectiveMs(c)))
      : 0;
    const t = racing ? easeOutCubic(Math.min(1, raceProgress)) : 0;

    // draw back-to-front by place so leaders appear on top near finish
    const drawOrder = [...byIndex].sort((a, b) => b.place - a.place);
    for (const car of drawOrder) {
      const team: Team = car.isPlayer ? player : rivalTeam(teamId, car.index);
      const lane = car.index;
      const y = LANE_TOP + lane * LANE_H;
      let x = START_X;
      if (racing) {
        const dest = finalX(car, leaderMs);
        const reactDelay = car.jumped ? 0.42 : Math.min(0.38, effectiveMs(car) / 1800);
        const local = Math.min(1, Math.max(0, (t - reactDelay) / Math.max(0.25, 1 - reactDelay)));
        const eased = easeOutCubic(local);
        x = START_X + (dest - START_X) * eased;
      }
      const smoke = phase === "racing" && raceProgress > 0.02 && raceProgress < 0.45 ? 1 - raceProgress / 0.45 : 0;
      const blur = phase === "racing" ? Math.min(1, raceProgress * 0.9) : 0;
      drawCar(ctx, x, y, team, car.isPlayer ? 1.12 : 1.02, smoke, blur, car.isPlayer && racing);

      if (car.isPlayer) {
        ctx.fillStyle = "#fff";
        ctx.font = "italic 800 12px Titillium Web, sans-serif";
        ctx.fillText("YOU", x - 14, y - 26);
        if (racing) {
          ctx.fillStyle = "rgba(225,6,0,0.9)";
          ctx.fillRect(x - 18, y - 30, 36, 2);
        }
      }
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
