import type { Bounds, Color, Element, GridStyle } from "../core/types";
import { dashArray, paintsFor, roundedRect } from "./paths";
import { anchorX, fontOf, layoutText, LINE_HEIGHT } from "./text";
import { isLinear } from "../core/elements";

export type Theme = { dark: boolean; bg: string; ink: string; grid: string; muted: string; accent: string };

export const THEMES: Record<"light" | "dark", Theme> = {
  light: { dark: false, bg: "#fbfbfd", ink: "#1e1f26", grid: "#d5d7e0", muted: "#8b8fa3", accent: "#6355e8" },
  dark: { dark: true, bg: "#14151a", ink: "#eceef4", grid: "#30333f", muted: "#80859a", accent: "#8f83ff" },
};

export const paintColor = (c: Color, theme: Theme) => (c === "ink" ? theme.ink : c);

/** Text drawn on top of paint needs to contrast with it, whatever the theme. */
export function textColor(e: Element, theme: Theme): string {
  if (e.type === "sticky") return "#23232b";
  if (e.stroke !== "ink") return e.stroke === "none" ? theme.ink : e.stroke;
  if (!/^#[0-9a-f]{6}$/i.test(e.fill)) return theme.ink;
  const v = parseInt(e.fill.slice(1), 16);
  const luma = 0.299 * (v >> 16) + 0.587 * ((v >> 8) & 255) + 0.114 * (v & 255);
  return luma > 140 ? "#1e1f26" : "#f7f7fb";
}

export type ImageLookup = (src: string) => HTMLImageElement | null;

const cache = new WeakMap<Element, { paths: { path: Path2D; paint: ReturnType<typeof paintsFor>[number] }[]; text: ReturnType<typeof layoutText> }>();

function prepared(e: Element) {
  let hit = cache.get(e);
  if (!hit) {
    const boxy = !["image", "text", "sticky", "stamp", "frame"].includes(e.type);
    hit = {
      paths: boxy ? paintsFor(e).map((paint) => ({ path: new Path2D(paint.d), paint })) : [],
      text: layoutText(e),
    };
    cache.set(e, hit);
  }
  return hit;
}

export function drawElement(ctx: CanvasRenderingContext2D, e: Element, theme: Theme, images: ImageLookup, hideText = false) {
  const { paths, text } = prepared(e);
  ctx.save();
  ctx.globalAlpha *= e.opacity;
  ctx.translate(e.x + e.w / 2, e.y + e.h / 2);
  ctx.rotate(e.rot);
  ctx.translate(-e.w / 2, -e.h / 2);
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (e.type === "sticky") {
    ctx.save();
    ctx.shadowColor = "rgba(20,20,40,.18)";
    ctx.shadowBlur = 16;
    ctx.shadowOffsetY = 6;
    ctx.fillStyle = e.fill === "none" ? "#ffe58a" : e.fill;
    ctx.fill(new Path2D(roundedRect(0, 0, e.w, e.h, 6)));
    ctx.restore();
  } else if (e.type === "frame") {
    const box = new Path2D(roundedRect(0, 0, e.w, e.h, 8));
    ctx.fillStyle = e.fill !== "none" ? e.fill : theme.dark ? "rgba(255,255,255,.025)" : "rgba(255,255,255,.7)";
    ctx.fill(box);
    ctx.strokeStyle = theme.grid;
    ctx.lineWidth = 1.5;
    ctx.stroke(box);
    ctx.fillStyle = theme.muted;
    ctx.font = "600 14px Inter, system-ui, sans-serif";
    ctx.textBaseline = "bottom";
    ctx.fillText(e.text || e.name || "Frame", 2, -6, Math.max(20, e.w));
  } else if (e.type === "image") {
    const img = e.src ? images(e.src) : null;
    if (img) ctx.drawImage(img, 0, 0, e.w, e.h);
    else {
      ctx.fillStyle = theme.grid;
      ctx.fillRect(0, 0, e.w, e.h);
    }
  } else if (e.type === "stamp") {
    ctx.font = `${Math.min(e.w, e.h) * 0.82}px "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = theme.ink;
    ctx.fillText(e.text, e.w / 2, e.h / 2 + e.h * 0.05);
  }

  if (e.type === "highlight") ctx.globalAlpha *= 0.38;
  const color = paintColor(e.stroke, theme);
  for (const { path, paint } of paths) {
    if (paint.fill) {
      ctx.fillStyle = paint.fill === "fill" ? paintColor(e.fill, theme) : color;
      ctx.fill(path);
    }
    if (paint.stroke && e.stroke !== "none") {
      ctx.strokeStyle = color;
      ctx.lineWidth = paint.width ?? e.strokeWidth;
      ctx.setLineDash(paint.dashed ? dashArray(e) : []);
      ctx.stroke(path);
    }
  }

  if (text && !hideText && e.type !== "stamp") {
    ctx.setLineDash([]);
    ctx.font = fontOf(e, text.size);
    ctx.textAlign = text.align;
    ctx.textBaseline = "middle";
    const lh = text.size * LINE_HEIGHT;
    if (isLinear(e)) {
      const w = Math.max(...text.lines.map((l) => ctx.measureText(l).width)) + 12;
      ctx.fillStyle = theme.bg;
      ctx.fillRect(text.x + text.width / 2 - w / 2, text.y, w, text.lines.length * lh);
    }
    ctx.fillStyle = textColor(e, theme);
    text.lines.forEach((line, i) => ctx.fillText(line, anchorX(text), text.y + lh * (i + 0.5)));
  }
  ctx.restore();
}

export function drawBackground(
  ctx: CanvasRenderingContext2D,
  view: Bounds,
  zoom: number,
  grid: GridStyle,
  theme: Theme,
) {
  ctx.fillStyle = theme.bg;
  ctx.fillRect(view.x, view.y, view.w, view.h);
  if (grid === "none") return;
  let step = 24;
  while (step * zoom < 14) step *= 4;
  const x0 = Math.floor(view.x / step) * step;
  const y0 = Math.floor(view.y / step) * step;
  if (grid === "dots") {
    const r = 1.2 / zoom;
    ctx.fillStyle = theme.grid;
    for (let x = x0; x < view.x + view.w; x += step)
      for (let y = y0; y < view.y + view.h; y += step) ctx.fillRect(x - r, y - r, r * 2, r * 2);
    return;
  }
  ctx.strokeStyle = theme.grid;
  ctx.globalAlpha = 0.5;
  ctx.lineWidth = 1 / zoom;
  ctx.beginPath();
  for (let x = x0; x < view.x + view.w; x += step) {
    ctx.moveTo(x, view.y);
    ctx.lineTo(x, view.y + view.h);
  }
  for (let y = y0; y < view.y + view.h; y += step) {
    ctx.moveTo(view.x, y);
    ctx.lineTo(view.x + view.w, y);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

const loaded = new Map<string, HTMLImageElement>();
const listeners = new Set<() => void>();

export function onImageLoad(fn: () => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

export const images: ImageLookup = (src) => {
  let img = loaded.get(src);
  if (!img) {
    img = new Image();
    img.onload = () => listeners.forEach((l) => l());
    img.src = src;
    loaded.set(src, img);
  }
  return img.complete && img.naturalWidth ? img : null;
};

export const decodeImages = (elements: Element[]) =>
  Promise.all(
    elements.flatMap((e) => {
      if (!e.src) return [];
      images(e.src);
      return [loaded.get(e.src)!.decode().catch(() => undefined)];
    }),
  );
