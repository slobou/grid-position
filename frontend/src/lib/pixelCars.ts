import type { Team } from "./teams";

/** Detailed top-down F1 sprite (64×24 logical px), nose toward +X. */
const CW = 64;
const CH = 24;

type RGB = [number, number, number];

function hexToRgb(hex: string): RGB {
  const h = hex.replace("#", "");
  const n = parseInt(h.length === 3 ? h.split("").map((c) => c + c).join("") : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function shade(rgb: RGB, f: number): string {
  return `rgb(${Math.round(rgb[0] * f)},${Math.round(rgb[1] * f)},${Math.round(rgb[2] * f)})`;
}

function mix(a: RGB, b: RGB, t: number): string {
  return `rgb(${Math.round(a[0] + (b[0] - a[0]) * t)},${Math.round(a[1] + (b[1] - a[1]) * t)},${Math.round(a[2] + (b[2] - a[2]) * t)})`;
}

const cache = new Map<string, HTMLCanvasElement>();

function px(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function drawSprite(ctx: CanvasRenderingContext2D, team: Team) {
  const p = hexToRgb(team.primary);
  const s = hexToRgb(team.secondary);
  const a = hexToRgb(team.accent);
  const dark = shade(p, 0.38);
  const mid = shade(p, 0.72);
  const lit = mix(p, [255, 255, 255], 0.4);
  const deep = shade(p, 0.22);
  const sec = team.secondary;
  const acc = team.accent;
  const metal = "#b8c0c8";
  const metalD = "#6a727c";

  ctx.clearRect(0, 0, CW, CH);

  // Ground shadow (soft block)
  px(ctx, 8, 20, 44, 3, "rgba(0,0,0,0.4)");
  px(ctx, 12, 19, 36, 1, "rgba(0,0,0,0.2)");

  // Tires with sidewall highlight
  const tire = (x: number, y: number) => {
    px(ctx, x, y, 7, 4, "#050505");
    px(ctx, x + 1, y + 1, 5, 2, "#1a1a1a");
    px(ctx, x + 2, y + 1, 2, 1, "#3a3a3a");
  };
  tire(10, 1);
  tire(34, 1);
  tire(10, 19);
  tire(34, 19);

  // Rear wing assembly
  px(ctx, 2, 4, 5, 16, sec);
  px(ctx, 1, 3, 7, 2, acc);
  px(ctx, 1, 19, 7, 2, acc);
  px(ctx, 3, 8, 3, 8, dark);
  px(ctx, 4, 10, 2, 4, deep);
  // endplates
  px(ctx, 1, 5, 2, 3, metalD);
  px(ctx, 1, 16, 2, 3, metalD);

  // Engine cover / body
  px(ctx, 7, 7, 34, 10, mid);
  px(ctx, 8, 6, 32, 1, lit);
  px(ctx, 8, 17, 32, 1, dark);
  px(ctx, 9, 8, 30, 8, team.primary);
  px(ctx, 10, 9, 28, 6, mid);

  // Sidepods with shading
  px(ctx, 12, 5, 18, 2, dark);
  px(ctx, 12, 17, 18, 2, deep);
  px(ctx, 14, 6, 14, 1, metalD);

  // Livery stripes
  px(ctx, 10, 11, 34, 2, sec);
  px(ctx, 12, 10, 8, 1, acc);
  px(ctx, 22, 13, 6, 1, lit);

  // Floor / bargeboard hint
  px(ctx, 16, 18, 12, 1, deep);

  // Nose cone taper
  px(ctx, 40, 8, 12, 8, mid);
  px(ctx, 44, 9, 10, 6, team.primary);
  px(ctx, 50, 10, 8, 4, mid);
  px(ctx, 54, 11, 6, 2, lit);
  px(ctx, 58, 11, 3, 2, metal);

  // Front wing
  px(ctx, 56, 4, 6, 16, sec);
  px(ctx, 55, 3, 8, 2, acc);
  px(ctx, 55, 19, 8, 2, acc);
  px(ctx, 57, 8, 3, 8, dark);
  px(ctx, 58, 6, 2, 2, metal);
  px(ctx, 58, 16, 2, 2, metal);

  // Cockpit + halo
  px(ctx, 22, 8, 12, 8, "#030303");
  px(ctx, 24, 9, 8, 6, "#0e0e12");
  px(ctx, 25, 10, 6, 4, "#1a2230");
  px(ctx, 24, 7, 8, 1, metal);
  px(ctx, 23, 8, 1, 6, metalD);
  px(ctx, 32, 8, 1, 6, metalD);
  px(ctx, 26, 9, 4, 1, "#d8dde4");

  // Mirror / camera
  px(ctx, 28, 6, 2, 1, metal);

  // Number plate / accent block
  px(ctx, 18, 12, 3, 2, acc);

  // Specular glints
  px(ctx, 11, 8, 14, 1, mix(p, [255, 255, 255], 0.55));
  px(ctx, 46, 10, 4, 1, mix(p, [255, 255, 255], 0.35));
}

export function getPixelCar(team: Team, scale = 2): HTMLCanvasElement {
  const key = `${team.id}:${scale}:v2`;
  const hit = cache.get(key);
  if (hit) return hit;

  const src = document.createElement("canvas");
  src.width = CW;
  src.height = CH;
  const sctx = src.getContext("2d")!;
  drawSprite(sctx, team);

  const out = document.createElement("canvas");
  out.width = CW * scale;
  out.height = CH * scale;
  const octx = out.getContext("2d")!;
  octx.imageSmoothingEnabled = false;
  octx.drawImage(src, 0, 0, out.width, out.height);
  cache.set(key, out);
  return out;
}

export function pixelCarDataUrl(team: Team, scale = 2): string {
  if (typeof document === "undefined") return "";
  return getPixelCar(team, scale).toDataURL("image/png");
}

export const PIXEL_CAR_W = CW;
export const PIXEL_CAR_H = CH;
