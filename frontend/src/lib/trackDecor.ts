/** Dense UR2D-style trackside scenery (educational homage layouts). */

import { CURB_W, RUNOFF_W, sampleAt, type BuiltTrack } from "./tracks";

function hash(i: number, salt: number) {
  let x = (i * 374761393 + salt * 668265263) | 0;
  x = (x ^ (x >>> 13)) * 1274126177;
  return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

function shadow(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.fillStyle = "rgba(0,0,0,0.28)";
  ctx.fillRect(x + 3, y + 4, w, h);
}

function crowdFill(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, seed: number) {
  const colors = ["#e10600", "#1e41ff", "#ffffff", "#ff8000", "#00d2be", "#f5c518", "#333", "#c8d0d8"];
  for (let py = y; py < y + h; py += 2) {
    for (let px = x; px < x + w; px += 2) {
      const r = hash((px * 17 + py * 31) | 0, seed);
      if (r < 0.12) continue;
      ctx.fillStyle = colors[(r * colors.length) | 0]!;
      ctx.fillRect(px, py, 2, 2);
    }
  }
}

function drawBuilding(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  roof: string,
  wall: string,
  windows = true,
) {
  shadow(ctx, x, y, w, h);
  ctx.fillStyle = wall;
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = roof;
  ctx.fillRect(x - 2, y - 4, w + 4, 6);
  ctx.fillStyle = "rgba(0,0,0,0.15)";
  ctx.fillRect(x, y + h - 3, w, 3);
  if (windows) {
    for (let row = 0; row < Math.floor((h - 8) / 8); row++) {
      for (let col = 0; col < Math.floor((w - 6) / 7); col++) {
        ctx.fillStyle = (row + col) % 3 === 0 ? "#f0e8a0" : "#2a3548";
        ctx.fillRect(x + 4 + col * 7, y + 6 + row * 8, 4, 4);
      }
    }
  }
}

function drawTree(ctx: CanvasRenderingContext2D, x: number, y: number, r: number) {
  shadow(ctx, x - r * 0.6, y - r * 0.2, r * 1.4, r * 0.7);
  ctx.fillStyle = "#0c2414";
  ctx.beginPath();
  ctx.arc(x + 1, y + 1, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#1f5a32";
  ctx.beginPath();
  ctx.arc(x, y, r * 0.9, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#3a8a4e";
  ctx.beginPath();
  ctx.arc(x - r * 0.25, y - r * 0.2, r * 0.45, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#2a6a3a";
  ctx.beginPath();
  ctx.arc(x + r * 0.3, y + r * 0.15, r * 0.35, 0, Math.PI * 2);
  ctx.fill();
}

function drawTireStack(ctx: CanvasRenderingContext2D, x: number, y: number, n = 3) {
  for (let i = 0; i < n; i++) {
    const ox = x + (i % 2) * 5;
    const oy = y - i * 4;
    ctx.fillStyle = "#111";
    ctx.beginPath();
    ctx.arc(ox, oy, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = "#444";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(ox - 3, oy - 3);
    ctx.lineTo(ox + 3, oy + 3);
    ctx.moveTo(ox + 3, oy - 3);
    ctx.lineTo(ox - 3, oy + 3);
    ctx.stroke();
  }
}

function drawGrandstand(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  ang: number,
  w: number,
  h: number,
  seed: number,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(ang);
  shadow(ctx, -w / 2, -h / 2, w, h);
  ctx.fillStyle = "#3a404c";
  ctx.fillRect(-w / 2, -h / 2, w, h);
  ctx.fillStyle = "#2a3038";
  ctx.fillRect(-w / 2, -h / 2, w, 5);
  // roof lip
  ctx.fillStyle = "#e10600";
  ctx.fillRect(-w / 2, -h / 2 - 3, w, 4);
  crowdFill(ctx, -w / 2 + 2, -h / 2 + 6, w - 4, h - 10, seed);
  ctx.restore();
}

function along(
  built: BuiltTrack,
  progress: number,
  side: number,
  dist: number,
): { x: number; y: number; ang: number; bend: number; nx: number; ny: number } {
  const s = sampleAt(built, progress);
  return {
    x: s.x + s.nx * side * dist,
    y: s.y + s.ny * side * dist,
    ang: Math.atan2(s.ty, s.tx),
    bend: s.bend,
    nx: s.nx,
    ny: s.ny,
  };
}

export function drawTrackEnvironment(ctx: CanvasRenderingContext2D, built: BuiltTrack) {
  const { def, path, samples } = built;
  const half = def.halfW;
  const slug = def.slug;

  // Base grass mottling
  ctx.fillStyle = "#143226";
  ctx.fillRect(0, 0, def.worldW, def.worldH);
  for (let y = 0; y < def.worldH; y += 9) {
    ctx.fillStyle = y % 18 === 0 ? "#1a3f2c" : "#16382a";
    ctx.fillRect(0, y, def.worldW, 5);
    ctx.fillStyle = "#0e281c";
    for (let x = (y * 5) % 16; x < def.worldW; x += 16) ctx.fillRect(x, y + 1, 4, 3);
  }

  // Monaco / coastal water band
  if (slug === "monaco") {
    ctx.fillStyle = "#1a5a8a";
    ctx.fillRect(def.worldW - 280, 0, 280, def.worldH);
    ctx.fillStyle = "#2478b0";
    for (let y = 0; y < def.worldH; y += 14) {
      ctx.fillRect(def.worldW - 280, y, 280, 6);
    }
    ctx.fillStyle = "#0e3a5c";
    for (let i = 0; i < 18; i++) {
      const wx = def.worldW - 40 - hash(i, 3) * 180;
      const wy = 80 + hash(i, 7) * (def.worldH - 160);
      ctx.beginPath();
      ctx.ellipse(wx, wy, 18 + hash(i, 2) * 10, 4, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Yacht / boat
    shadow(ctx, def.worldW - 210, 420, 150, 48);
    ctx.fillStyle = "#e8eef4";
    ctx.fillRect(def.worldW - 210, 420, 150, 42);
    ctx.fillStyle = "#c8a070";
    ctx.fillRect(def.worldW - 200, 428, 130, 18);
    ctx.fillStyle = "#2a3540";
    ctx.fillRect(def.worldW - 185, 408, 70, 16);
    ctx.fillStyle = "#8899aa";
    ctx.fillRect(def.worldW - 175, 400, 40, 10);
    // smaller boats
    for (const [bx, by] of [
      [def.worldW - 90, 720],
      [def.worldW - 140, 980],
      [def.worldW - 70, 1180],
    ] as const) {
      ctx.fillStyle = "#f4f4f8";
      ctx.fillRect(bx, by, 48, 14);
      ctx.fillStyle = "#1e41ff";
      ctx.fillRect(bx + 8, by - 8, 20, 10);
    }
  }

  // Gravel traps outside high-bend samples
  for (let i = 0; i < samples.length; i += 6) {
    const s = samples[i]!;
    if (s.bend < 0.28) continue;
    const side = s.bend > 0.45 ? (i % 2 === 0 ? 1 : -1) : i % 2 === 0 ? 1 : -1;
    const gx = s.x + s.nx * side * (half + CURB_W + 10);
    const gy = s.y + s.ny * side * (half + CURB_W + 10);
    ctx.save();
    ctx.translate(gx, gy);
    ctx.rotate(Math.atan2(s.ty, s.tx));
    ctx.fillStyle = "#9a8a62";
    ctx.fillRect(-28, -18, 56, 36);
    ctx.fillStyle = "#b8a878";
    for (let p = 0; p < 40; p++) {
      const px = -24 + hash(i + p, 1) * 48;
      const py = -14 + hash(i + p, 2) * 28;
      ctx.fillRect(px, py, 2, 2);
    }
    // painted runoff stripes
    if (s.bend > 0.4) {
      ctx.fillStyle = "#e8e0d0";
      for (let k = 0; k < 5; k++) ctx.fillRect(-26 + k * 11, -16, 4, 32);
      ctx.fillStyle = "#e10600";
      for (let k = 0; k < 5; k++) ctx.fillRect(-22 + k * 11, -16, 4, 32);
    }
    ctx.restore();
  }

  // Runoff / gravel ribbon under path
  ctx.strokeStyle = "#7a7058";
  ctx.lineWidth = (half + CURB_W + RUNOFF_W) * 2;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke(path);
  ctx.strokeStyle = "#948868";
  ctx.lineWidth = (half + CURB_W + RUNOFF_W * 0.55) * 2;
  ctx.stroke(path);

  // Tire stacks at heavy bends
  for (let i = 0; i < samples.length; i += 10) {
    const s = samples[i]!;
    if (s.bend < 0.32) continue;
    for (const side of [-1, 1] as const) {
      const tx = s.x + s.nx * side * (half + CURB_W + RUNOFF_W + 4);
      const ty = s.y + s.ny * side * (half + CURB_W + RUNOFF_W + 4);
      drawTireStack(ctx, tx, ty, 3 + (i % 2));
    }
  }

  // Barriers
  for (let i = 0; i < samples.length; i += 7) {
    const s = samples[i]!;
    if (s.bend < 0.2) continue;
    for (const side of [-1, 1] as const) {
      const bx = s.x + s.nx * side * (half + CURB_W + RUNOFF_W + 8);
      const by = s.y + s.ny * side * (half + CURB_W + RUNOFF_W + 8);
      ctx.fillStyle = side === 1 ? "#c45c1a" : "#222";
      ctx.fillRect(bx - 5, by - 3, 10, 6);
    }
  }

  // Tree clusters in infield / outside
  for (let i = 0; i < samples.length; i += 14) {
    const s = samples[i]!;
    if (s.bend > 0.55) continue;
    const side = i % 28 < 14 ? 1 : -1;
    const base = half + RUNOFF_W + 36 + hash(i, 9) * 40;
    const cx = s.x + s.nx * side * base;
    const cy = s.y + s.ny * side * base;
    drawTree(ctx, cx, cy, 10 + hash(i, 4) * 8);
    if (hash(i, 5) > 0.4) drawTree(ctx, cx + 16, cy - 8, 8 + hash(i, 6) * 6);
    if (hash(i, 8) > 0.55) drawTree(ctx, cx - 12, cy + 10, 7 + hash(i, 1) * 5);
  }

  // Crowd grandstands on straights
  for (let i = 0; i < samples.length; i += 36) {
    const s = samples[i]!;
    if (s.bend > 0.18) continue;
    const side = def.pitSide;
    const g = along(built, s.s / built.length, side, half + RUNOFF_W + 62);
    drawGrandstand(ctx, g.x, g.y, g.ang, 90 + hash(i, 2) * 40, 28 + hash(i, 3) * 10, i + def.id * 99);
  }

  // Theme buildings
  const buildingProg =
    slug === "monaco"
      ? [0.08, 0.18, 0.32, 0.48, 0.62, 0.78, 0.9]
      : slug === "monza"
        ? [0.12, 0.35, 0.55, 0.75]
        : slug === "silverstone"
          ? [0.2, 0.45, 0.7]
          : slug === "suzuka"
            ? [0.15, 0.4, 0.65, 0.85]
            : [0.22, 0.5, 0.72];

  for (let bi = 0; bi < buildingProg.length; bi++) {
    const p = buildingProg[bi]!;
    const side = bi % 2 === 0 ? -def.pitSide : def.pitSide;
    const b = along(built, p, side, half + RUNOFF_W + 78 + hash(bi, 11) * 30);
    const roofs =
      slug === "monaco"
        ? ["#4a6a8a", "#8a6a4a", "#c45c3a", "#2a5080"]
        : slug === "monza"
          ? ["#6a7a4a", "#8a4040", "#4a5a6a"]
          : ["#5a6070", "#8a7040", "#406080"];
    const walls = slug === "monaco" ? ["#c8c0b0", "#a8b0b8", "#d0c8b8"] : ["#9098a4", "#788090", "#a0a8b0"];
    ctx.save();
    ctx.translate(b.x, b.y);
    ctx.rotate(b.ang + (side > 0 ? Math.PI / 2 : -Math.PI / 2));
    drawBuilding(
      ctx,
      -30 - hash(bi, 2) * 20,
      -20,
      50 + hash(bi, 3) * 40,
      28 + hash(bi, 4) * 22,
      roofs[bi % roofs.length]!,
      walls[bi % walls.length]!,
    );
    ctx.restore();
  }

  // Pit buildings near start
  {
    const pit = along(built, 0.02, def.pitSide, half + 48);
    ctx.save();
    ctx.translate(pit.x, pit.y);
    ctx.rotate(pit.ang);
    shadow(ctx, -70, -18, 140, 36);
    ctx.fillStyle = "#3a4450";
    ctx.fillRect(-70, -18, 140, 36);
    ctx.fillStyle = "#e10600";
    ctx.fillRect(-70, -22, 140, 6);
    ctx.fillStyle = "#1a2030";
    for (let g = 0; g < 6; g++) ctx.fillRect(-60 + g * 22, -8, 16, 20);
    ctx.fillStyle = "#f0f0f0";
    ctx.font = "bold 9px sans-serif";
    ctx.fillText("PIT", -12, -10);
    ctx.restore();
  }

  // Bridges (Suzuka / Monza feel)
  if (slug === "suzuka" || slug === "monza") {
    const br = along(built, slug === "suzuka" ? 0.42 : 0.28, 0, 0);
    ctx.save();
    ctx.translate(br.x, br.y);
    ctx.rotate(br.ang);
    ctx.fillStyle = "#4a5058";
    ctx.fillRect(-half - 20, -10, (half + 20) * 2, 20);
    ctx.fillStyle = "#2a3038";
    ctx.fillRect(-half - 24, -14, 8, 28);
    ctx.fillRect(half + 16, -14, 8, 28);
    ctx.fillStyle = "#c8a84a";
    ctx.fillRect(-half - 20, -2, (half + 20) * 2, 4);
    ctx.restore();
  }

  // Sponsor signage boards
  for (let i = 8; i < samples.length; i += 42) {
    const s = samples[i]!;
    const side = -def.pitSide;
    const bx = s.x + s.nx * side * (half + 20);
    const by = s.y + s.ny * side * (half + 20);
    ctx.save();
    ctx.translate(bx, by);
    ctx.rotate(Math.atan2(s.ty, s.tx) + (Math.PI / 2) * side);
    const colors = ["#e10600", "#1e41ff", "#ff8000", "#00d2be", "#ffffff", "#f5c518"];
    shadow(ctx, -20, -5, 40, 10);
    ctx.fillStyle = colors[i % colors.length]!;
    ctx.fillRect(-20, -5, 40, 10);
    ctx.fillStyle = "#111";
    ctx.fillRect(-16, -3, 32, 6);
    ctx.restore();
  }

  // Curbs
  ctx.strokeStyle = "#c01010";
  ctx.lineWidth = (half + CURB_W) * 2;
  ctx.stroke(path);
  ctx.save();
  ctx.setLineDash([10, 10]);
  ctx.strokeStyle = "#f4f4f4";
  ctx.lineWidth = (half + CURB_W) * 2;
  ctx.stroke(path);
  ctx.restore();

  // Asphalt + grain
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

  // Skids
  ctx.save();
  ctx.setLineDash([18, 36]);
  ctx.strokeStyle = "rgba(12,12,12,0.4)";
  ctx.lineWidth = 3;
  ctx.stroke(path);
  ctx.restore();

  // Center line
  ctx.save();
  ctx.setLineDash([12, 14]);
  ctx.strokeStyle = "rgba(210,214,222,0.4)";
  ctx.lineWidth = 2;
  ctx.stroke(path);
  ctx.restore();

  // Pit lane ribbon
  ctx.strokeStyle = "#3a404a";
  ctx.lineWidth = 26;
  ctx.lineCap = "butt";
  ctx.beginPath();
  for (let t = 0; t <= 1; t += 0.04) {
    const p = sampleAt(built, (0.92 + t * 0.16) % 1);
    const px = p.x + p.nx * def.pitSide * (half + 34);
    const py = p.y + p.ny * def.pitSide * (half + 34);
    if (t === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.stroke();
  ctx.strokeStyle = "#c8a84a";
  ctx.lineWidth = 2;
  ctx.stroke();

  // Start/finish chequer + grid boxes
  const sf = sampleAt(built, 0);
  ctx.save();
  ctx.translate(sf.x, sf.y);
  ctx.rotate(Math.atan2(sf.ty, sf.tx));
  for (let i = -5; i < 5; i++) {
    for (let j = 0; j < 2; j++) {
      ctx.fillStyle = (i + j) % 2 === 0 ? "#fff" : "#111";
      ctx.fillRect(j * 12 - 6, i * 11, 12, 11);
    }
  }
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
}
