"use client";

import { useEffect, useRef, useState } from "react";
import { getPixelCar } from "@/lib/pixelCars";
import { getPixelGantry } from "@/lib/pixelGantry";
import { teamById } from "@/lib/teams";
import {
  CURB_W,
  LAPS,
  MAX_RACE_MS,
  MIN_RACE_MS,
  RUNOFF_W,
  VIEW_H,
  VIEW_W,
  buildTrack,
  mixSeed,
  projectPoint,
  sampleAhead,
  sampleAt,
  surfaceAt,
  trackById,
  worldFromProgress,
  type BuiltTrack,
} from "@/lib/tracks";
import {
  playCollision,
  playCurbHit,
  playFinalLap,
  playFinishFanfare,
  playJump,
  playLapBeep,
  playLaunch,
  playLightOn,
  playLightsOut,
  playRivalPass,
  startEngine,
  stopEngine,
  updateEngine,
} from "@/lib/sound";

type Keys = { up: boolean; down: boolean; left: boolean; right: boolean };

export type RaceFinish = {
  raceMs: number;
  place: number;
  lap: number;
  offTrackMs: number;
  reactionMs: number;
  jumped: boolean;
  dnf?: boolean;
};

type Props = {
  teamId: number;
  trackId: number;
  seed: string;
  onFinish: (result: RaceFinish) => void;
  onStatus?: (s: string) => void;
};

type CarState = {
  x: number;
  y: number;
  angle: number;
  /** Signed: negative = reverse. */
  speed: number;
  team: number;
  ai: boolean;
  raceDist: number;
  lastProgress: number;
  finished: boolean;
  finishMs: number;
  place: number;
  gridSlot: number;
  stuck: number;
};

type Phase = "lights" | "racing" | "classification";

const MAX_SPEED = 268;
const MAX_REVERSE = 95;
const ACCEL = 200;
const BRAKE = 360;
const COAST_DRAG = 22;
const GRASS_DRAG = 120;
const CURB_DRAG = 42;
const STEER_RATE = 3.2;
const JUMP_LOCK_MS = 900;
const LAUNCH_BOOST_MS = 1400;
const CAM_LERP = 0.14;
/** <1 zooms out so more track fits the viewport. */
const CAM_ZOOM = 0.72;
const STUCK_RESET_S = 2.0;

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

function shuffleOrder(seedBig: bigint, n: number): number[] {
  const arr = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(mixSeed(seedBig, 900 + i) * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

export function RaceDrive({ teamId, trackId, seed, onFinish, onStatus }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const miniRef = useRef<HTMLCanvasElement>(null);
  const keys = useRef<Keys>({ up: false, down: false, left: false, right: false });
  const cars = useRef<CarState[]>([]);
  const cam = useRef({ x: 0, y: 0 });
  const builtRef = useRef<BuiltTrack | null>(null);
  const phaseRef = useRef<Phase>("lights");
  const litRef = useRef(0);
  const lightsOutRef = useRef(false);
  const lightsOutAt = useRef<number | null>(null);
  const launched = useRef(false);
  const reactionMsRef = useRef(0);
  const jumpedRef = useRef(false);
  const raceStartedAt = useRef(0);
  const raf = useRef(0);
  const finishedRef = useRef(false);
  const offTrackMs = useRef(0);
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;
  const timers = useRef<number[]>([]);

  const [hud, setHud] = useState({
    lap: 1,
    speed: 0,
    place: 1,
    elapsed: 0,
    gap: "—",
    locked: false,
    surface: "asphalt" as string,
    lit: 0,
    lightsOut: false,
    phase: "lights" as Phase,
    reactLive: 0,
  });
  const [classification, setClassification] = useState<
    { place: number; team: number; timeMs: number; you: boolean; dnf?: boolean }[] | null
  >(null);

  const trackName = trackById(trackId).name;

  useEffect(() => {
    const seedBig = BigInt(seed);
    const built = buildTrack(trackId);
    builtRef.current = built;
    const halfW = built.def.halfW;

    const rivals = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter((t) => t !== teamId).slice(0, 4);
    const fieldTeams = [teamId, ...rivals];
    const order = shuffleOrder(seedBig, fieldTeams.length);

    // Grid: staggered 2-wide behind the line (progress just before 0)
    cars.current = order.map((ord, slot) => {
      const team = fieldTeams[ord]!;
      const row = Math.floor(slot / 2);
      const col = slot % 2;
      const progress = 1 - 0.016 - row * 0.024;
      const lateral = (col === 0 ? -1 : 1) * (halfW * 0.45);
      const w = worldFromProgress(built, progress, lateral);
      return {
        x: w.x,
        y: w.y,
        angle: w.angle,
        speed: 0,
        team,
        ai: team !== teamId,
        raceDist: progress > 0.5 ? progress - 1 : progress,
        lastProgress: progress,
        finished: false,
        finishMs: 0,
        place: slot + 1,
        gridSlot: slot,
        stuck: 0,
      };
    });
    // Ensure player is index 0 for HUD logic — reorder array putting player first but keep positions
    const playerIdx = cars.current.findIndex((c) => !c.ai);
    if (playerIdx > 0) {
      const [p] = cars.current.splice(playerIdx, 1);
      cars.current.unshift(p!);
    }

    const p0 = cars.current[0]!;
    cam.current = { x: p0.x, y: p0.y };
    phaseRef.current = "lights";
    litRef.current = 0;
    lightsOutRef.current = false;
    lightsOutAt.current = null;
    launched.current = false;
    reactionMsRef.current = 0;
    jumpedRef.current = false;
    finishedRef.current = false;
    offTrackMs.current = 0;
    raceStartedAt.current = 0;
    keys.current = { up: false, down: false, left: false, right: false };
    setClassification(null);
    onStatus?.(`Grid set — ${trackName}. Watch the gantry.`);

    // Lights sequence on the circuit
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    let delay = 800;
    let prevLit = 0;
    for (let i = 1; i <= 5; i++) {
      const t = window.setTimeout(() => {
        litRef.current = i;
        if (i > prevLit) playLightOn();
        prevLit = i;
      }, delay);
      timers.current.push(t);
      delay += 700;
    }
    const hold = 450 + Math.floor(mixSeed(seedBig, 11) * 1500);
    timers.current.push(
      window.setTimeout(() => {
        lightsOutRef.current = true;
        litRef.current = 0;
        lightsOutAt.current = performance.now();
        playLightsOut();
        onStatus?.("Lights out — launch!");
      }, delay + hold),
    );

    const down = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (e.code === "Space" || k === " ") {
        e.preventDefault();
        tryLaunch();
        return;
      }
      if (["w", "arrowup", "s", "arrowdown", "a", "arrowleft", "d", "arrowright"].includes(k)) {
        e.preventDefault();
      }
      if (phaseRef.current !== "racing") return;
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

    const tryLaunch = () => {
      if (launched.current || phaseRef.current !== "lights") return;
      if (!lightsOutRef.current) {
        launched.current = true;
        jumpedRef.current = true;
        reactionMsRef.current = 0;
        playJump();
        beginRacing();
        onStatus?.("Jump start — lock penalty.");
        return;
      }
      const t0 = lightsOutAt.current ?? performance.now();
      const ms = Math.max(0, Math.round(performance.now() - t0));
      if (ms > 0 && ms < 100) {
        onStatus?.("Impossible reaction (<100 ms) — wait and try Space again.");
        return;
      }
      launched.current = true;
      jumpedRef.current = false;
      reactionMsRef.current = ms;
      playLaunch();
      beginRacing();
      onStatus?.(`Launch ${ms} ms — drive ${LAPS} laps.`);
    };

    let lastLapFloor = 0;
    let lastPlayerPlace = 1;
    let curbCool = 0;
    let hitCool = 0;
    let passCool = 0;

    const beginRacing = () => {
      phaseRef.current = "racing";
      raceStartedAt.current = performance.now();
      lastLapFloor = 0;
      startEngine();
      // Launch bias from reaction
      const player = cars.current[0]!;
      if (!jumpedRef.current) {
        const boost = Math.max(0, (380 - reactionMsRef.current) / 90);
        player.speed = 40 + boost;
      }
    };

    window.addEventListener("keydown", down, { passive: false });
    window.addEventListener("keyup", up);

    let last = performance.now();
    let hudAcc = 0;

    const finishRace = (orderCars: CarState[], elapsed: number, dnf: boolean) => {
      if (finishedRef.current) return;
      finishedRef.current = true;
      stopEngine();
      phaseRef.current = "classification";
      const player = cars.current[0]!;
      if (!dnf) playFinishFanfare();
      setClassification(
        orderCars.map((c) => ({
          place: c.place,
          team: c.team,
          timeMs: c.finished ? c.finishMs : Math.floor(elapsed),
          you: !c.ai,
          dnf: dnf && !c.ai,
        })),
      );
      const raceMs = dnf
        ? Math.max(MIN_RACE_MS, Math.min(MAX_RACE_MS, Math.floor(elapsed)))
        : Math.max(MIN_RACE_MS, Math.min(MAX_RACE_MS, player.finishMs));
      window.setTimeout(() => {
        onFinishRef.current({
          raceMs,
          place: dnf ? cars.current.length : player.place,
          lap: Math.min(LAPS, Math.floor(Math.max(0, player.raceDist)) + 1),
          offTrackMs: Math.floor(offTrackMs.current),
          reactionMs: reactionMsRef.current,
          jumped: jumpedRef.current,
          dnf,
        });
      }, dnf ? 900 : 2200);
    };

    const list = cars.current;

    const tick = (now: number) => {
      const dt = Math.min(0.04, (now - last) / 1000);
      last = now;
      const builtNow = builtRef.current!;
      const half = builtNow.def.halfW;
      const wallLimit = half + CURB_W + RUNOFF_W + 10;
      const phase = phaseRef.current;
      curbCool = Math.max(0, curbCool - dt);
      hitCool = Math.max(0, hitCool - dt);
      passCool = Math.max(0, passCool - dt);

      if (phase === "racing") {
        const elapsed = now - raceStartedAt.current;
        const lockLeft = jumpedRef.current ? Math.max(0, JUMP_LOCK_MS - elapsed) : 0;
        const launchBoost = !jumpedRef.current && elapsed < LAUNCH_BOOST_MS;
        const playerRef = list[0]!;

        for (let i = 0; i < list.length; i++) {
          const c = list[i]!;
          if (c.finished) continue;
          const proj = projectPoint(builtNow, c.x, c.y);
          const surf = surfaceAt(half, proj.dist);
          const onGrass = surf === "grass";
          const onCurb = surf === "curb";

          const dProg = wrapDelta(proj.progress, c.lastProgress);
          if (dProg > -0.4) c.raceDist += dProg;
          c.lastProgress = proj.progress;

          if (c.ai) {
            const lookFar = sampleAhead(builtNow, proj.progress, 160 + mixSeed(seedBig, 20 + i) * 40);
            const lookNear = sampleAhead(builtNow, proj.progress, 70);
            const linePull = sampleAt(builtNow, proj.progress + 0.006);
            // Defend / attack vs player
            const gap = playerRef.raceDist - c.raceDist;
            let lane = mixSeed(seedBig, 50 + i) * 14 - 7;
            if (gap > -0.08 && gap < 0.04 && !playerRef.finished) {
              // Player nearby — defend outside or dive inside on straights
              const bendNow = Math.max(lookNear.bend, lookFar.bend);
              if (bendNow < 0.22 && gap > 0) lane = -Math.sign(playerRef.x - c.x || 1) * 16;
              else lane = Math.sign(proj.lateral || 1) * 14;
            }
            const aimX = lookFar.x * 0.45 + lookNear.x * 0.25 + (linePull.x + linePull.nx * lane) * 0.3;
            const aimY = lookFar.y * 0.45 + lookNear.y * 0.25 + (linePull.y + linePull.ny * lane) * 0.3;
            const angErr = normAngle(Math.atan2(aimY - c.y, aimX - c.x) - c.angle);
            const skill = 0.9 + mixSeed(seedBig, 70 + i) * 0.09;
            const bend = Math.max(lookNear.bend, lookFar.bend, sampleAhead(builtNow, proj.progress, 220).bend);
            // Brake earlier into corners
            const targetSpeed =
              MAX_SPEED * skill * (1 - bend * 0.72) * (onGrass ? 0.35 : 1) * (onCurb ? 0.85 : 1);
            if (c.speed < targetSpeed - 8) c.speed += ACCEL * 0.85 * dt;
            else if (c.speed > targetSpeed + 4) c.speed -= BRAKE * (0.65 + bend * 0.5) * dt;
            c.angle += Math.max(-STEER_RATE * 1.15, Math.min(STEER_RATE * 1.15, angErr * 3.8)) * dt;
            c.speed = Math.max(0, c.speed);
          } else if (lockLeft > 0) {
            if (c.speed > 0) c.speed = Math.max(0, c.speed - BRAKE * dt);
            else c.speed = Math.min(0, c.speed + BRAKE * dt);
          } else {
            const steerMul = 0.6 + Math.min(1, Math.abs(c.speed) / 110) * 0.5;
            if (keys.current.left) c.angle -= STEER_RATE * steerMul * dt;
            if (keys.current.right) c.angle += STEER_RATE * steerMul * dt;
            if (keys.current.up) {
              if (c.speed < 0) c.speed += BRAKE * 1.1 * dt; // brake out of reverse
              else c.speed += ACCEL * (launchBoost ? 1.35 : 1) * (onGrass ? 0.5 : 1) * dt;
            }
            if (keys.current.down) {
              if (c.speed > 12) c.speed -= BRAKE * dt;
              else c.speed -= ACCEL * 0.7 * dt; // reverse
            }
            if (onGrass) offTrackMs.current += dt * 1000;
            if (onCurb && curbCool <= 0 && Math.abs(c.speed) > 40) {
              playCurbHit();
              curbCool = 0.35;
            }
          }

          // Soft recenter when deep in runoff
          if (proj.dist > half + 16) {
            c.x -= proj.sample.nx * proj.lateral * 2.2 * dt;
            c.y -= proj.sample.ny * proj.lateral * 2.2 * dt;
          }

          // Hard barrier: bounce / slide instead of pinning
          if (proj.dist > wallLimit) {
            const push = (proj.dist - wallLimit + 2) * 2.5;
            c.x -= proj.sample.nx * Math.sign(proj.lateral || 1) * push;
            c.y -= proj.sample.ny * Math.sign(proj.lateral || 1) * push;
            // Kill outward velocity; keep tangential slide
            const outward = Math.cos(c.angle) * proj.sample.nx + Math.sin(c.angle) * proj.sample.ny;
            if (outward * Math.sign(proj.lateral || 1) > 0) {
              c.speed *= -0.35;
              if (!c.ai && hitCool <= 0) {
                playCollision();
                hitCool = 0.4;
              }
            } else {
              c.speed *= 0.55;
            }
            // Nudge heading back along track
            const trackAng = Math.atan2(proj.sample.ty, proj.sample.tx);
            c.angle = normAngle(c.angle + normAngle(trackAng - c.angle) * 0.35);
          }

          const turnTax = c.ai ? 0 : keys.current.left || keys.current.right ? 12 : 0;
          if (c.speed > 0) c.speed -= (COAST_DRAG + turnTax) * dt;
          else if (c.speed < 0) c.speed += COAST_DRAG * dt;
          if (onCurb) {
            if (c.speed > 0) c.speed -= CURB_DRAG * dt;
            else c.speed += CURB_DRAG * 0.5 * dt;
          }
          if (onGrass) {
            if (c.speed > 0) c.speed -= GRASS_DRAG * dt;
            else c.speed += GRASS_DRAG * 0.6 * dt;
          }

          const maxFwd = MAX_SPEED * (onGrass ? 0.55 : 1);
          c.speed = Math.max(-MAX_REVERSE, Math.min(maxFwd, c.speed));
          c.x += Math.cos(c.angle) * c.speed * dt;
          c.y += Math.sin(c.angle) * c.speed * dt;

          // World bounds: bounce, never pin
          const margin = 48;
          if (c.x < margin) {
            c.x = margin;
            c.speed *= -0.4;
            c.angle = normAngle(Math.PI - c.angle);
            if (!c.ai && hitCool <= 0) {
              playCollision();
              hitCool = 0.35;
            }
          } else if (c.x > builtNow.def.worldW - margin) {
            c.x = builtNow.def.worldW - margin;
            c.speed *= -0.4;
            c.angle = normAngle(Math.PI - c.angle);
            if (!c.ai && hitCool <= 0) {
              playCollision();
              hitCool = 0.35;
            }
          }
          if (c.y < margin) {
            c.y = margin;
            c.speed *= -0.4;
            c.angle = normAngle(-c.angle);
            if (!c.ai && hitCool <= 0) {
              playCollision();
              hitCool = 0.35;
            }
          } else if (c.y > builtNow.def.worldH - margin) {
            c.y = builtNow.def.worldH - margin;
            c.speed *= -0.4;
            c.angle = normAngle(-c.angle);
            if (!c.ai && hitCool <= 0) {
              playCollision();
              hitCool = 0.35;
            }
          }

          // Stuck detector → snap back to racing line
          if (!c.ai) {
            if (Math.abs(c.speed) < 10 && Math.abs(dProg) < 0.0004) c.stuck += dt;
            else c.stuck = 0;
            if (c.stuck >= STUCK_RESET_S) {
              const reset = worldFromProgress(builtNow, proj.progress, 0);
              c.x = reset.x;
              c.y = reset.y;
              c.angle = reset.angle;
              c.speed = 40;
              c.stuck = 0;
              onStatus?.("Auto-reset to racing line.");
              playCollision();
            }
          }

          if (c.raceDist >= LAPS) {
            c.raceDist = LAPS;
            c.finished = true;
            c.finishMs = Math.floor(elapsed);
            c.speed = 0;
          }
        }

        const orderCars = [...list].sort((a, b) => {
          if (a.finished && b.finished) return a.finishMs - b.finishMs;
          if (a.finished) return -1;
          if (b.finished) return 1;
          return b.raceDist - a.raceDist;
        });
        orderCars.forEach((c, idx) => {
          c.place = idx + 1;
        });

        const player = list[0]!;
        let gapStr = "LEADER";
        if (player.place > 1) {
          const ahead = orderCars[player.place - 2]!;
          const dDist = (ahead.raceDist - player.raceDist) * builtNow.length;
          gapStr = formatGap(Math.floor((dDist / Math.max(80, Math.abs(player.speed))) * 1000));
        }

        // Lap / pass audio
        const lapFloor = Math.floor(Math.max(0, player.raceDist));
        if (lapFloor > lastLapFloor && lapFloor < LAPS) {
          if (lapFloor === LAPS - 1) playFinalLap();
          else playLapBeep();
          lastLapFloor = lapFloor;
        }
        if (player.place < lastPlayerPlace && passCool <= 0) {
          playRivalPass();
          passCool = 0.8;
        }
        lastPlayerPlace = player.place;

        updateEngine(player.speed, keys.current.up, MAX_SPEED);

        cam.current.x += (player.x - cam.current.x) * CAM_LERP;
        cam.current.y += (player.y - cam.current.y) * CAM_LERP;

        hudAcc += dt;
        if (hudAcc > 0.08) {
          hudAcc = 0;
          const proj = projectPoint(builtNow, player.x, player.y);
          setHud({
            lap: Math.min(LAPS, Math.floor(Math.max(0, player.raceDist)) + 1),
            speed: Math.round(player.speed),
            place: player.place,
            elapsed: Math.floor(elapsed),
            gap: gapStr,
            locked: lockLeft > 0,
            surface: surfaceAt(half, proj.dist),
            lit: 0,
            lightsOut: true,
            phase,
            reactLive: reactionMsRef.current,
          });
        }

        if (player.finished && !finishedRef.current) {
          finishRace(orderCars, elapsed, false);
        } else if (elapsed > MAX_RACE_MS && !finishedRef.current) {
          finishRace(orderCars, elapsed, false);
        }
      } else if (phase === "lights") {
        // Camera holds on grid / gantry
        const focus = sampleAt(builtNow, 0);
        cam.current.x += (focus.x - cam.current.x) * 0.08;
        cam.current.y += (focus.y - 40 - cam.current.y) * 0.08;
        hudAcc += dt;
        if (hudAcc > 0.08) {
          hudAcc = 0;
          const live =
            lightsOutRef.current && lightsOutAt.current
              ? Math.max(0, Math.round(performance.now() - lightsOutAt.current))
              : 0;
          setHud({
            lap: 1,
            speed: 0,
            place: (cars.current[0]?.gridSlot ?? 0) + 1,
            elapsed: 0,
            gap: "GRID",
            locked: false,
            surface: "asphalt",
            lit: litRef.current,
            lightsOut: lightsOutRef.current,
            phase,
            reactLive: live,
          });
        }
      }

      draw();
      if (!finishedRef.current) raf.current = requestAnimationFrame(tick);
    };

    const drawWorld = (ctx: CanvasRenderingContext2D, builtNow: BuiltTrack) => {
      const { def, path } = builtNow;
      const half = def.halfW;
      // Grass stripes
      ctx.fillStyle = "#143226";
      ctx.fillRect(0, 0, def.worldW, def.worldH);
      for (let y = 0; y < def.worldH; y += 10) {
        ctx.fillStyle = y % 20 === 0 ? "#1a3d2a" : "#16402c";
        ctx.fillRect(0, y, def.worldW, 5);
        ctx.fillStyle = "#0f2a1e";
        for (let x = (y * 3) % 14; x < def.worldW; x += 14) {
          ctx.fillRect(x, y, 3, 3);
        }
      }

      // Trees (outside ribbon)
      for (let i = 0; i < builtNow.samples.length; i += 18) {
        const s = builtNow.samples[i]!;
        const side = i % 36 === 0 ? 1 : -1;
        const tx = s.x + s.nx * side * (half + RUNOFF_W + 28 + (i % 7) * 3);
        const ty = s.y + s.ny * side * (half + RUNOFF_W + 28 + (i % 5) * 2);
        ctx.fillStyle = "#0d2818";
        ctx.fillRect(tx - 3, ty - 3, 7, 7);
        ctx.fillStyle = "#245c38";
        ctx.fillRect(tx - 2, ty - 5, 5, 5);
        ctx.fillStyle = "#3a7a4a";
        ctx.fillRect(tx - 1, ty - 6, 3, 3);
      }

      // Gravel / runoff
      ctx.strokeStyle = "#6b6348";
      ctx.lineWidth = (half + CURB_W + RUNOFF_W) * 2;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.stroke(path);
      ctx.strokeStyle = "#8a8060";
      ctx.lineWidth = (half + CURB_W + RUNOFF_W * 0.55) * 2;
      ctx.stroke(path);

      // Barriers / tire walls on outside of high-bend samples
      for (let i = 0; i < builtNow.samples.length; i += 8) {
        const s = builtNow.samples[i]!;
        if (s.bend < 0.25) continue;
        for (const side of [-1, 1] as const) {
          const bx = s.x + s.nx * side * (half + CURB_W + RUNOFF_W + 6);
          const by = s.y + s.ny * side * (half + CURB_W + RUNOFF_W + 6);
          ctx.fillStyle = side === 1 ? "#c45c1a" : "#1a1a1a";
          ctx.fillRect(bx - 4, by - 3, 8, 6);
          ctx.fillStyle = "#e8e0d0";
          ctx.fillRect(bx - 3, by - 2, 2, 2);
        }
      }

      // Grandstands on long stretches (low bend)
      for (let i = 0; i < builtNow.samples.length; i += 40) {
        const s = builtNow.samples[i]!;
        if (s.bend > 0.2) continue;
        const side = def.pitSide;
        const gx = s.x + s.nx * side * (half + RUNOFF_W + 55);
        const gy = s.y + s.ny * side * (half + RUNOFF_W + 55);
        ctx.save();
        ctx.translate(gx, gy);
        ctx.rotate(Math.atan2(s.ty, s.tx));
        ctx.fillStyle = "#2a303c";
        ctx.fillRect(-40, -12, 80, 22);
        ctx.fillStyle = "#e10600";
        ctx.fillRect(-40, -12, 80, 3);
        for (let r = 0; r < 3; r++) {
          for (let c = 0; c < 10; c++) {
            ctx.fillStyle = ((c + r) % 3 === 0 ? "#e10600" : "#8899aa");
            ctx.fillRect(-36 + c * 7, -6 + r * 5, 5, 3);
          }
        }
        ctx.restore();
      }

      // Sponsor boards
      for (let i = 10; i < builtNow.samples.length; i += 55) {
        const s = builtNow.samples[i]!;
        const side = -def.pitSide;
        const bx = s.x + s.nx * side * (half + 22);
        const by = s.y + s.ny * side * (half + 22);
        ctx.save();
        ctx.translate(bx, by);
        ctx.rotate(Math.atan2(s.ty, s.tx) + Math.PI / 2 * side);
        const colors = ["#e10600", "#1e41ff", "#ff8000", "#00d2be", "#ffffff"];
        ctx.fillStyle = colors[i % colors.length]!;
        ctx.fillRect(-18, -4, 36, 8);
        ctx.fillStyle = "#111";
        ctx.fillRect(-14, -2, 28, 4);
        ctx.restore();
      }

      // Curbs — tight red/white blocks
      ctx.strokeStyle = "#c01010";
      ctx.lineWidth = (half + CURB_W) * 2;
      ctx.stroke(path);
      ctx.save();
      ctx.setLineDash([10, 10]);
      ctx.strokeStyle = "#f4f4f4";
      ctx.lineWidth = (half + CURB_W) * 2;
      ctx.stroke(path);
      ctx.restore();

      // Asphalt base + grain
      ctx.strokeStyle = "#2a2e36";
      ctx.lineWidth = half * 2;
      ctx.stroke(path);
      ctx.save();
      ctx.strokeStyle = "#323640";
      ctx.lineWidth = half * 2 - 6;
      ctx.stroke(path);
      ctx.setLineDash([3, 7]);
      ctx.strokeStyle = "rgba(0,0,0,0.18)";
      ctx.lineWidth = half * 1.4;
      ctx.stroke(path);
      ctx.restore();

      // Skid marks
      ctx.save();
      ctx.setLineDash([18, 36]);
      ctx.strokeStyle = "rgba(12,12,12,0.4)";
      ctx.lineWidth = 4;
      ctx.stroke(path);
      ctx.setLineDash([8, 52]);
      ctx.strokeStyle = "rgba(20,20,20,0.25)";
      ctx.lineWidth = 2;
      ctx.stroke(path);
      ctx.restore();

      // Center dashed
      ctx.save();
      ctx.setLineDash([12, 14]);
      ctx.strokeStyle = "rgba(210,214,222,0.4)";
      ctx.lineWidth = 2;
      ctx.stroke(path);
      ctx.restore();

      // Pit lane (parallel ribbon near start)
      const pitFrom = sampleAt(builtNow, 0.92);
      const pitTo = sampleAt(builtNow, 0.08);
      ctx.strokeStyle = "#3a404a";
      ctx.lineWidth = 28;
      ctx.lineCap = "butt";
      ctx.beginPath();
      for (let t = 0; t <= 1; t += 0.05) {
        const p = sampleAt(builtNow, (0.92 + t * 0.16) % 1);
        const px = p.x + p.nx * def.pitSide * (half + 34);
        const py = p.y + p.ny * def.pitSide * (half + 34);
        if (t === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.strokeStyle = "#c8a84a";
      ctx.lineWidth = 2;
      ctx.stroke();

      // Start/finish + grid boxes
      const sf = sampleAt(builtNow, 0);
      ctx.save();
      ctx.translate(sf.x, sf.y);
      ctx.rotate(Math.atan2(sf.ty, sf.tx));
      for (let i = -5; i < 5; i++) {
        for (let j = 0; j < 2; j++) {
          ctx.fillStyle = (i + j) % 2 === 0 ? "#fff" : "#111";
          ctx.fillRect(j * 12 - 6, i * 11, 12, 11);
        }
      }
      // Grid boxes behind line
      for (let row = 0; row < 3; row++) {
        for (let col = 0; col < 2; col++) {
          const gx = -55 - row * 48;
          const gy = (col === 0 ? -1 : 1) * (half * 0.35) - 14;
          ctx.strokeStyle = "rgba(255,255,255,0.55)";
          ctx.lineWidth = 2;
          ctx.strokeRect(gx, gy, 40, 28);
        }
      }
      ctx.restore();

      // Gantry over start
      const gantry = getPixelGantry(litRef.current, lightsOutRef.current, 3);
      ctx.save();
      ctx.translate(sf.x, sf.y);
      ctx.rotate(Math.atan2(sf.ty, sf.tx));
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(gantry, -gantry.width / 2, -half - gantry.height - 8);
      ctx.restore();

      void pitFrom;
      void pitTo;
    };

    const draw = () => {
      const canvas = canvasRef.current;
      const mini = miniRef.current;
      const builtNow = builtRef.current;
      if (!canvas || !builtNow) return;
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
      ctx.save();
      ctx.translate(VIEW_W / 2, VIEW_H / 2);
      ctx.scale(CAM_ZOOM, CAM_ZOOM);
      ctx.translate(-cam.current.x, -cam.current.y);
      drawWorld(ctx, builtNow);

      for (const c of cars.current) {
        const team = teamById(c.team);
        const sprite = getPixelCar(team, 2);
        ctx.save();
        ctx.translate(c.x, c.y);
        // Drop shadow under car
        ctx.fillStyle = "rgba(0,0,0,0.35)";
        ctx.beginPath();
        ctx.ellipse(2, 6, sprite.width * 0.38, 5, c.angle, 0, Math.PI * 2);
        ctx.fill();
        // Sprite nose faces +X — rotate by heading only.
        ctx.rotate(c.angle);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(sprite, -sprite.width / 2, -sprite.height / 2);
        if (!c.ai) {
          ctx.fillStyle = "#fff";
          ctx.beginPath();
          ctx.arc(-sprite.width / 2 - 4, 0, 3, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
      ctx.restore();

      // Reaction readout during lights
      if (phaseRef.current === "lights") {
        ctx.fillStyle = "rgba(0,0,0,0.55)";
        ctx.fillRect(VIEW_W / 2 - 90, 16, 180, 36);
        ctx.fillStyle = lightsOutRef.current ? "#fff" : "#e10600";
        ctx.font = "bold italic 22px Titillium Web, sans-serif";
        ctx.textAlign = "center";
        const liveMs =
          lightsOutRef.current && lightsOutAt.current
            ? Math.max(0, Math.round(performance.now() - lightsOutAt.current))
            : 0;
        const label = !lightsOutRef.current
          ? litRef.current === 0
            ? "ARMING…"
            : `${litRef.current}/5`
          : launched.current && jumpedRef.current
            ? "JUMP"
            : launched.current
              ? `${(reactionMsRef.current / 1000).toFixed(3)}`
              : `${(liveMs / 1000).toFixed(3)}`;
        ctx.fillText(label, VIEW_W / 2, 42);
      }

      if (mini) {
        const mctx = mini.getContext("2d");
        if (mctx) {
          const mw = 168;
          const mh = 114;
          const mscale = Math.min(mw / builtNow.def.worldW, mh / builtNow.def.worldH) * 0.9;
          mini.width = mw * scale;
          mini.height = mh * scale;
          mini.style.width = `${mw}px`;
          mini.style.height = `${mh}px`;
          mctx.setTransform(scale, 0, 0, scale, 0, 0);
          mctx.fillStyle = "rgba(8,10,14,0.85)";
          mctx.fillRect(0, 0, mw, mh);
          mctx.save();
          mctx.translate(mw / 2, mh / 2);
          mctx.scale(mscale, mscale);
          mctx.translate(-builtNow.def.worldW / 2, -builtNow.def.worldH / 2);
          mctx.strokeStyle = "#556070";
          mctx.lineWidth = builtNow.def.halfW * 2;
          mctx.lineJoin = "round";
          mctx.stroke(builtNow.path);
          for (const c of cars.current) {
            mctx.fillStyle = c.ai ? teamById(c.team).primary : "#fff";
            mctx.beginPath();
            mctx.arc(c.x, c.y, c.ai ? 16 : 20, 0, Math.PI * 2);
            mctx.fill();
          }
          mctx.restore();
          mctx.strokeStyle = "rgba(225,6,0,0.75)";
          mctx.lineWidth = 2;
          mctx.strokeRect(1, 1, mw - 2, mh - 2);
        }
      }
    };

    (window as unknown as { __gridRace?: unknown }).__gridRace = {
      player: () => {
        const c = cars.current[0];
        const b = builtRef.current;
        if (!c || !b) return null;
        const proj = projectPoint(b, c.x, c.y);
        return {
          x: c.x,
          y: c.y,
          angle: c.angle,
          speed: c.speed,
          raceDist: c.raceDist,
          place: c.place,
          progress: proj.progress,
          phase: phaseRef.current,
        };
      },
      setKeys: (k: Partial<Keys>) => Object.assign(keys.current, k),
      launch: () => tryLaunch(),
    };

    raf.current = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf.current);
      timers.current.forEach((t) => window.clearTimeout(t));
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      stopEngine();
      delete (window as unknown as { __gridRace?: unknown }).__gridRace;
    };
  }, [onStatus, seed, teamId, trackId, trackName]);

  const retire = () => {
    if (phaseRef.current !== "racing" || finishedRef.current) return;
    const builtNow = builtRef.current;
    if (!builtNow) return;
    const elapsed = performance.now() - raceStartedAt.current;
    const orderCars = [...cars.current].sort((a, b) => b.raceDist - a.raceDist);
    orderCars.forEach((c, idx) => {
      c.place = idx + 1;
    });
    onStatus?.("Retired — DNF.");
    // Inline finish without waiting for classification delay helpers from effect
    finishedRef.current = true;
    stopEngine();
    phaseRef.current = "classification";
    setClassification(
      orderCars.map((c) => ({
        place: c.place,
        team: c.team,
        timeMs: c.finished ? c.finishMs : Math.floor(elapsed),
        you: !c.ai,
        dnf: !c.ai,
      })),
    );
    window.setTimeout(() => {
      onFinish({
        raceMs: Math.max(MIN_RACE_MS, Math.min(MAX_RACE_MS, Math.floor(elapsed))),
        place: cars.current.length,
        lap: Math.min(LAPS, Math.floor(Math.max(0, cars.current[0]?.raceDist ?? 0)) + 1),
        offTrackMs: Math.floor(offTrackMs.current),
        reactionMs: reactionMsRef.current,
        jumped: jumpedRef.current,
        dnf: true,
      });
    }, 700);
  };

  return (
    <div className="race-stage" style={{ position: "relative" }}>
      <div className="race-hud">
        <div className="stat">
          <div className="label">{hud.phase === "lights" ? "Grid" : "Lap"}</div>
          <div className="value">
            {hud.phase === "lights" ? `P${hud.place}` : `${hud.lap}/${LAPS}`}
          </div>
        </div>
        <div className="stat">
          <div className="label">Pos</div>
          <div className="value">P{hud.place}</div>
        </div>
        <div className="stat">
          <div className="label">Gap</div>
          <div className="value" style={{ fontSize: 15 }}>
            {hud.gap}
          </div>
        </div>
        <div className="stat">
          <div className="label">{hud.phase === "lights" ? "React" : "Speed"}</div>
          <div className="value">
            {hud.phase === "lights"
              ? hud.lightsOut
                ? (hud.reactLive / 1000).toFixed(2)
                : `${hud.lit}/5`
              : hud.speed}
          </div>
        </div>
        <div className="stat">
          <div className="label">Time</div>
          <div className="value">{(hud.elapsed / 1000).toFixed(1)}s</div>
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <p className="controls-hint" style={{ margin: 0, flex: 1 }}>
          {hud.phase === "lights"
            ? hud.lightsOut
              ? "Space / click — launch on lights-out"
              : `${trackName} · cars on the grid · wait for lights out`
            : hud.locked
              ? "Jump-start lock — wait"
              : `WASD · S reverse · stuck auto-resets · ${trackName}${hud.surface === "grass" ? " · OFF TRACK" : ""}`}
        </p>
        {hud.phase === "racing" && (
          <button className="btn ghost slim" type="button" onClick={retire}>
            Retire (DNF)
          </button>
        )}
      </div>

      <div style={{ position: "relative", marginTop: 8 }}>
        <canvas
          ref={canvasRef}
          width={VIEW_W}
          height={VIEW_H}
          role="img"
          aria-label={`${trackName} circuit race`}
          onClick={() => {
            const g = (window as unknown as { __gridRace?: { launch: () => void } }).__gridRace;
            g?.launch();
          }}
          style={{
            width: "100%",
            maxWidth: VIEW_W,
            height: "auto",
            borderRadius: 8,
            background: "#163528",
            display: "block",
            cursor: hud.phase === "lights" ? "pointer" : "default",
          }}
        />
        <canvas
          ref={miniRef}
          width={168}
          height={114}
          aria-label="Minimap"
          style={{ position: "absolute", right: 10, top: 10, borderRadius: 6, pointerEvents: "none" }}
        />
      </div>

      {classification && (
        <div className="panel" style={{ marginTop: 12 }} role="dialog" aria-label="Race classification">
          <div className="banner">Classification · {trackName}</div>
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
                  <span>{row.dnf ? "DNF" : `${(row.timeMs / 1000).toFixed(2)}s`}</span>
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
