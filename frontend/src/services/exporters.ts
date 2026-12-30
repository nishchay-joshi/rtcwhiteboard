import type { Bounds, Doc, Element } from "../core/types";
import { boundsOfElements } from "../core/geometry";
import { dashArray, paintsFor, roundedRect } from "../canvas/paths";
import { anchorX, FONTS, layoutText, LINE_HEIGHT } from "../canvas/text";
import { decodeImages, drawElement, images, paintColor, textColor, type Theme } from "../canvas/render";

const PAD = 40;

const xml = (s: string) =>
  s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

function exportBounds(elements: Element[]): Bounds {
  const b = boundsOfElements(elements) ?? { x: 0, y: 0, w: 400, h: 300 };
  return { x: b.x - PAD, y: b.y - PAD, w: b.w + PAD * 2, h: b.h + PAD * 2 };
}

export async function renderPng(elements: Element[], theme: Theme): Promise<Blob> {
  await decodeImages(elements);
  const b = exportBounds(elements);
  // stay inside browser canvas limits on huge boards
  const scale = Math.min(2, 8000 / Math.max(b.w, b.h), Math.sqrt(32e6 / (b.w * b.h)));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(b.w * scale);
  canvas.height = Math.ceil(b.h * scale);
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.scale(scale, scale);
  ctx.translate(-b.x, -b.y);
  elements.forEach((e) => drawElement(ctx, e, theme, images));
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("PNG export failed"))), "image/png"),
  );
}

function elementSvg(e: Element, theme: Theme): string {
  const parts: string[] = [];
  const color = xml(paintColor(e.stroke, theme));

  if (e.type === "sticky") {
    parts.push(`<path d="${roundedRect(0, 0, e.w, e.h, 6)}" fill="${xml(e.fill === "none" ? "#ffe58a" : e.fill)}"/>`);
  } else if (e.type === "frame") {
    parts.push(
      `<path d="${roundedRect(0, 0, e.w, e.h, 8)}" fill="${e.fill === "none" ? "none" : xml(e.fill)}" stroke="${theme.grid}" stroke-width="1.5"/>`,
      `<text x="2" y="-8" fill="${theme.muted}" font-size="14" font-family="sans-serif">${xml(e.text || e.name || "Frame")}</text>`,
    );
  } else if (e.type === "image") {
    parts.push(`<image href="${xml(e.src ?? "")}" width="${e.w}" height="${e.h}" preserveAspectRatio="none"/>`);
  } else if (e.type === "stamp") {
    parts.push(
      `<text x="${e.w / 2}" y="${e.h / 2}" font-size="${Math.min(e.w, e.h) * 0.82}" text-anchor="middle" dominant-baseline="central">${xml(e.text)}</text>`,
    );
  } else if (e.type !== "text") {
    for (const p of paintsFor(e)) {
      const fill = p.fill ? (p.fill === "fill" ? xml(paintColor(e.fill, theme)) : color) : "none";
      const dash = p.dashed && e.dash !== "solid" ? ` stroke-dasharray="${dashArray(e).join(" ")}"` : "";
      const stroke =
        p.stroke && e.stroke !== "none"
          ? ` stroke="${color}" stroke-width="${p.width ?? e.strokeWidth}" stroke-linecap="round" stroke-linejoin="round"${dash}`
          : "";
      parts.push(`<path d="${p.d}" fill="${fill}"${stroke}/>`);
    }
  }

  const t = e.type === "stamp" ? null : layoutText(e);
  if (t) {
    const lh = t.size * LINE_HEIGHT;
    const anchor = t.align === "left" ? "start" : t.align === "right" ? "end" : "middle";
    parts.push(
      `<text font-family="${xml(FONTS[e.font])}" font-size="${t.size}" fill="${xml(textColor(e, theme))}" text-anchor="${anchor}" dominant-baseline="central" xml:space="preserve">` +
        t.lines.map((line, i) => `<tspan x="${anchorX(t)}" y="${t.y + lh * (i + 0.5)}">${xml(line)}</tspan>`).join("") +
        `</text>`,
    );
  }

  const opacity = e.opacity * (e.type === "highlight" ? 0.38 : 1);
  const rotate = e.rot ? ` rotate(${(e.rot * 180) / Math.PI} ${e.w / 2} ${e.h / 2})` : "";
  return `<g transform="translate(${e.x} ${e.y})${rotate}" opacity="${opacity}">${parts.join("")}</g>`;
}

export function renderSvg(elements: Element[], theme: Theme): string {
  const b = exportBounds(elements);
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.ceil(b.w)}" height="${Math.ceil(b.h)}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}">`,
    `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${theme.bg}"/>`,
    ...elements.map((e) => elementSvg(e, theme)),
    "</svg>",
  ].join("\n");
}

export const serializeDoc = (doc: Doc) => JSON.stringify({ app: "whiteboard", version: 2, ...doc });

const TYPES = new Set([
  "rectangle", "ellipse", "diamond", "triangle", "star", "hexagon", "line", "arrow",
  "draw", "highlight", "text", "sticky", "frame", "image", "stamp",
]);

const finite = (...v: unknown[]) => v.every((x) => typeof x === "number" && Number.isFinite(x));

/** Files and clipboards are untrusted: keep only records the renderer can survive. */
export function isElement(v: unknown): v is Element {
  if (!v || typeof v !== "object") return false;
  const e = v as Element;
  return (
    typeof e.id === "string" &&
    TYPES.has(e.type) &&
    finite(e.x, e.y, e.w, e.h, e.rot, e.z, e.strokeWidth, e.opacity, e.fontSize) &&
    e.fontSize > 0 &&
    typeof e.text === "string" &&
    typeof e.stroke === "string" &&
    typeof e.fill === "string" &&
    (e.points === undefined || (Array.isArray(e.points) && e.points.every((p) => p && finite(p.x, p.y)))) &&
    // only inline images: a board file must never make the browser call out to a server
    (e.src === undefined || (typeof e.src === "string" && e.src.startsWith("data:image/") && e.src.length < 8_000_000))
  );
}

export function parseDoc(raw: string): Doc {
  const data = JSON.parse(raw) as Partial<Doc> & { app?: string };
  if (data?.app !== "whiteboard" || !Array.isArray(data.pages) || !data.pages.length || !data.elements) {
    throw new Error("Not a whiteboard file");
  }
  const elements: Doc["elements"] = {};
  const pages = data.pages.map((p, order) => {
    const id = String(p.id);
    const list = (data.elements as Record<string, unknown>)[id];
    elements[id] = Array.isArray(list) ? list.filter(isElement).sort((a, b) => a.z - b.z) : [];
    return { id, name: String(p.name ?? `Page ${order + 1}`), order };
  });
  return { name: String(data.name ?? "Imported board"), pages, elements };
}

export function download(name: string, data: Blob | string, type = "application/octet-stream") {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  // revoking synchronously can cancel the download in some browsers
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
