import type { Element, FontKey } from "../core/types";
import { isLinear, isShape } from "../core/elements";

export const FONTS: Record<FontKey, string> = {
  sans: 'Inter, "Segoe UI", system-ui, sans-serif',
  hand: '"Segoe Print", "Bradley Hand", "Comic Sans MS", cursive',
  serif: 'Georgia, "Times New Roman", serif',
  mono: '"Cascadia Code", Consolas, "SF Mono", monospace',
};

export const LINE_HEIGHT = 1.3;
export const STICKY_PAD = 16;

export const fontOf = (e: Element, size = e.fontSize) => `${e.type === "sticky" ? 500 : 400} ${size}px ${FONTS[e.font]}`;

let ctx: CanvasRenderingContext2D | null = null;
function measurer(font: string) {
  ctx ??= document.createElement("canvas").getContext("2d")!;
  ctx.font = font;
  return ctx;
}

/** How many characters fit, at least one. Only measures about as much as that. */
function fits(m: CanvasRenderingContext2D, text: string, max: number): number {
  let low = 1;
  let high = 16;
  while (high < text.length && m.measureText(text.slice(0, high)).width <= max) {
    low = high;
    high *= 2;
  }
  high = Math.min(high, text.length);
  if (m.measureText(text.slice(0, high)).width <= max) return high;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (m.measureText(text.slice(0, mid)).width <= max) low = mid;
    else high = mid;
  }
  return low;
}

export function wrap(text: string, font: string, max: number): string[] {
  if (max === Infinity) return text.split("\n");
  const m = measurer(font);
  const out: string[] = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const token of paragraph.split(/(\s+)/)) {
      if (!token) continue;
      if (!line || m.measureText(line + token).width <= max) line += token;
      else {
        out.push(line.trimEnd());
        line = token.trimStart();
      }
      // break words that are wider than the box on their own
      for (let cut = fits(m, line, max); cut < line.length; cut = fits(m, line, max)) {
        out.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    out.push(line);
  }
  return out;
}

export type TextLayout = { lines: string[]; size: number; x: number; y: number; width: number; align: Element["align"] };

/** Where an element's text goes, in local coords. y is the top of the first line. */
export function layoutText(e: Element): TextLayout | null {
  if (!e.text) return null;
  let size = e.fontSize;
  let width: number;
  if (e.type === "text") width = e.autoWidth ? Infinity : e.w;
  else if (e.type === "sticky") width = Math.max(20, e.w - STICKY_PAD * 2);
  else if (isLinear(e)) width = Math.max(120, e.w * 0.8);
  else if (e.type === "frame") return null;
  else width = Math.max(20, e.w * (e.type === "rectangle" ? 1 : 0.7) - 16);

  let lines = wrap(e.text, fontOf(e, size), width);
  if (e.type === "sticky") {
    // shrink to fit, like a real sticky note
    const fitsAt = (next: number) => {
      size = next;
      lines = wrap(e.text, fontOf(e, size), width);
      return lines.length * size * LINE_HEIGHT <= e.h - STICKY_PAD * 2;
    };
    if (!fitsAt(size)) {
      let low = Math.min(9, size);
      let high = size;
      while (high - low > 1) {
        const middle = Math.floor((low + high) / 2);
        if (fitsAt(middle)) low = middle;
        else high = middle;
      }
      fitsAt(low);
    }
  }
  const height = lines.length * size * LINE_HEIGHT;
  const boxW = width === Infinity ? e.w : width;

  if (e.type === "text") return { lines, size, x: 0, y: 0, width: boxW, align: e.align };
  let cx = e.w / 2;
  let cy = e.h / 2;
  if (isLinear(e) && e.points && e.points.length > 1) {
    const [a, b] = [e.points[0], e.points[e.points.length - 1]];
    cx = (a.x + b.x) / 2 + (e.bend?.x ?? 0);
    cy = (a.y + b.y) / 2 + (e.bend?.y ?? 0);
  }
  if (e.type === "triangle") cy = e.h * 0.66;
  const align = isShape(e.type) || e.type === "sticky" ? e.align : "center";
  return { lines, size, x: cx - boxW / 2, y: cy - height / 2, width: boxW, align };
}

export const anchorX = (t: TextLayout) => (t.align === "left" ? t.x : t.align === "right" ? t.x + t.width : t.x + t.width / 2);

/** Recompute the box of a text element after its content or font changed. */
export function fitText(e: Element): Element {
  if (e.type !== "text") return e;
  const font = fontOf(e);
  const lines = wrap(e.text || " ", font, e.autoWidth ? Infinity : e.w);
  const m = measurer(font);
  const w = e.autoWidth ? Math.max(12, ...lines.map((l) => m.measureText(l).width + 2)) : e.w;
  return { ...e, w, h: lines.length * e.fontSize * LINE_HEIGHT };
}
