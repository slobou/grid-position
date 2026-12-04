/** Pixel-art F1 start-light gantry (logical 72×28), integer-scaled. */

const GW = 72;
const GH = 28;

const cache = new Map<string, HTMLCanvasElement>();

function px(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, color: string) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function drawGantrySprite(ctx: CanvasRenderingContext2D, litCount: number, lightsOut: boolean) {
  ctx.clearRect(0, 0, GW, GH);

  // poles
  px(ctx, 2, 10, 3, 18, "#3a424e");
  px(ctx, 67, 10, 3, 18, "#3a424e");
  px(ctx, 1, 10, 1, 18, "#2a3038");
  px(ctx, 70, 10, 1, 18, "#2a3038");

  // crossbeam
  px(ctx, 0, 8, 72, 4, "#4a5564");
  px(ctx, 0, 8, 72, 1, "#6a7584");
  px(ctx, 0, 11, 72, 1, "#2a3038");

  // housing
  px(ctx, 6, 0, 60, 10, "#0d1016");
  px(ctx, 6, 0, 60, 1, "#5a6575");
  px(ctx, 6, 9, 60, 1, "#1a1f28");
  px(ctx, 6, 0, 1, 10, "#3a424e");
  px(ctx, 65, 0, 1, 10, "#3a424e");

  for (let i = 0; i < 5; i++) {
    const lx = 11 + i * 11;
    const on = !lightsOut && i < litCount;
    // bezel
    px(ctx, lx, 2, 7, 7, "#2a1010");
    px(ctx, lx + 1, 3, 5, 5, "#1a0808");
    if (on) {
      // pixel glow ring
      px(ctx, lx - 1, 1, 9, 1, "rgba(225,6,0,0.35)");
      px(ctx, lx - 1, 9, 9, 1, "rgba(225,6,0,0.35)");
      px(ctx, lx - 1, 2, 1, 7, "rgba(225,6,0,0.35)");
      px(ctx, lx + 7, 2, 1, 7, "rgba(225,6,0,0.35)");
      px(ctx, lx + 1, 3, 5, 5, "#ff2a2a");
      px(ctx, lx + 2, 4, 3, 3, "#ff6b6b");
      px(ctx, lx + 2, 4, 1, 1, "#ffe0e0");
    } else {
      px(ctx, lx + 2, 4, 3, 3, "#140606");
    }
  }
}

export function getPixelGantry(litCount: number, lightsOut: boolean, scale = 3): HTMLCanvasElement {
  const key = `${litCount}:${lightsOut ? 1 : 0}:${scale}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const src = document.createElement("canvas");
  src.width = GW;
  src.height = GH;
  drawGantrySprite(src.getContext("2d")!, litCount, lightsOut);

  const out = document.createElement("canvas");
  out.width = GW * scale;
  out.height = GH * scale;
  const octx = out.getContext("2d")!;
  octx.imageSmoothingEnabled = false;
  octx.drawImage(src, 0, 0, out.width, out.height);
  cache.set(key, out);
  return out;
}
