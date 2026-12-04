import type { Team } from "./teams";

/** Hi-res pixel F1 sprite (48×18 logical pixels), team-colored. */
const CW = 48;
const CH = 18;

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

function px(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function drawSprite(ctx: CanvasRenderingContext2D, team: Team) {
  const p = hexToRgb(team.primary);
  const s = hexToRgb(team.secondary);
  const a = hexToRgb(team.accent);
  const dark = shade(p, 0.45);
  const mid = shade(p, 0.75);
  const lit = mix(p, [255, 255, 255], 0.35);
  const sec = team.secondary;
  const acc = team.accent;

  ctx.clearRect(0, 0, CW, CH);

  // shadow
  px(ctx, 6, 15, 36, 2, "rgba(0,0,0,0.35)");

  // tires (rounded blocks)
  const tire = (x: number, y: number) => {
    px(ctx, x, y, 5, 3, "#0a0a0a");
    px(ctx, x + 1, y + 1, 3, 1, "#333");
  };
  tire(8, 2);
  tire(28, 2);
  tire(8, 13);
  tire(28, 13);

  // rear wing
  px(ctx, 2, 3, 3, 12, sec);
  px(ctx, 1, 2, 5, 1, acc);
  px(ctx, 1, 15, 5, 1, acc);
  px(ctx, 3, 7, 2, 4, dark);

  // body / sidepods
  px(ctx, 5, 5, 28, 8, mid);
  px(ctx, 6, 4, 26, 1, lit);
  px(ctx, 6, 13, 26, 1, dark);
  px(ctx, 7, 6, 24, 6, team.primary);

  // livery stripe
  px(ctx, 8, 8, 26, 2, sec);

  // nose taper
  px(ctx, 33, 6, 8, 6, mid);
  px(ctx, 38, 7, 5, 4, team.primary);
  px(ctx, 42, 8, 3, 2, lit);

  // front wing
  px(ctx, 44, 3, 3, 12, sec);
  px(ctx, 43, 2, 5, 1, acc);
  px(ctx, 43, 15, 5, 1, acc);

  // cockpit
  px(ctx, 18, 6, 8, 6, "#050505");
  px(ctx, 19, 7, 6, 4, "#111");
  // halo
  px(ctx, 19, 5, 6, 1, "#d0d0d0");
  px(ctx, 18, 6, 1, 3, "#c0c0c0");
  px(ctx, 25, 6, 1, 3, "#c0c0c0");

  // highlight pixels
  px(ctx, 10, 5, 10, 1, mix(p, [255, 255, 255], 0.45));
  px(ctx, 12, 9, 2, 1, acc);
}

export function getPixelCar(team: Team, scale = 3): HTMLCanvasElement {
  const key = `${team.id}:${scale}`;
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

export function pixelCarDataUrl(team: Team, scale = 3): string {
  if (typeof document === "undefined") return "";
  return getPixelCar(team, scale).toDataURL("image/png");
}

export const PIXEL_CAR_W = CW;
export const PIXEL_CAR_H = CH;
