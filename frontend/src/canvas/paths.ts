import type { ArrowHead, Element, Point } from "../core/types";
import { linearPath, outlinePoints } from "../core/geometry";

export type Paint = {
  d: string;
  fill: "fill" | "stroke" | null;
  stroke: boolean;
  width?: number;
  dashed?: boolean;
};

const n = (v: number) => Math.round(v * 100) / 100;

function rng(seed: number) {
  let s = seed || 1;
  return () => {
    s = (Math.imul(s, 48271) >>> 0) % 2147483647;
    return s / 2147483647;
  };
}

export function polyline(pts: Point[], closed = false): string {
  if (!pts.length) return "";
  return `M${pts.map((p) => `${n(p.x)} ${n(p.y)}`).join("L")}${closed ? "Z" : ""}`;
}

/** Quadratic smoothing through segment midpoints: turns jittery input into ink. */
export function smooth(pts: Point[]): string {
  if (pts.length === 1) return `M${n(pts[0].x)} ${n(pts[0].y)}l0.01 0`;
  if (pts.length < 3) return polyline(pts);
  let d = `M${n(pts[0].x)} ${n(pts[0].y)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const mx = (pts[i].x + pts[i + 1].x) / 2;
    const my = (pts[i].y + pts[i + 1].y) / 2;
    d += `Q${n(pts[i].x)} ${n(pts[i].y)} ${n(mx)} ${n(my)}`;
  }
  const last = pts[pts.length - 1];
  return `${d}L${n(last.x)} ${n(last.y)}`;
}

/** Hand-drawn version of a polyline: two passes, each segment slightly bowed. */
function rough(pts: Point[], closed: boolean, seed: number): string {
  const rand = rng(seed);
  const all = closed ? [...pts, pts[0]] : pts;
  let d = "";
  for (let pass = 0; pass < 2; pass++) {
    const j = () => (rand() - 0.5) * 3;
    for (let i = 1; i < all.length; i++) {
      const a = all[i - 1];
      const b = all[i];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const bow = (rand() - 0.5) * Math.min(6, len * 0.04);
      const nx = len ? -(b.y - a.y) / len : 0;
      const ny = len ? (b.x - a.x) / len : 0;
      d += `M${n(a.x + j())} ${n(a.y + j())}Q${n((a.x + b.x) / 2 + nx * bow)} ${n((a.y + b.y) / 2 + ny * bow)} ${n(b.x + j())} ${n(b.y + j())}`;
    }
  }
  return d;
}

export function roundedRect(x: number, y: number, w: number, h: number, r: number): string {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  return `M${n(x + k)} ${n(y)}h${n(w - 2 * k)}q${n(k)} 0 ${n(k)} ${n(k)}v${n(h - 2 * k)}q0 ${n(k)} ${n(-k)} ${n(k)}h${n(2 * k - w)}q${n(-k)} 0 ${n(-k)} ${n(-k)}v${n(2 * k - h)}q0 ${n(-k)} ${n(k)} ${n(-k)}Z`;
}

function head(kind: ArrowHead, tip: Point, from: Point, width: number): Paint[] {
  if (kind === "none") return [];
  const size = 10 + width * 2;
  const angle = Math.atan2(tip.y - from.y, tip.x - from.x);
  if (kind === "dot") {
    const r = size / 3;
    return [{ d: `M${n(tip.x - r)} ${n(tip.y)}a${n(r)} ${n(r)} 0 1 0 ${n(2 * r)} 0a${n(r)} ${n(r)} 0 1 0 ${n(-2 * r)} 0Z`, fill: "stroke", stroke: true }];
  }
  const wing = (s: number) => ({ x: tip.x - size * Math.cos(angle + s), y: tip.y - size * Math.sin(angle + s) });
  const pts = [wing(0.48), tip, wing(-0.48)];
  return kind === "triangle"
    ? [{ d: polyline(pts, true), fill: "stroke", stroke: true }]
    : [{ d: polyline(pts), fill: null, stroke: true }];
}

/** Vector description of an element in local coords; shared by canvas and SVG export. */
export function paintsFor(e: Element): Paint[] {
  const dashed = e.dash !== "solid";
  if (e.type === "draw") return [{ d: smooth(e.points ?? []), fill: null, stroke: true, dashed }];
  if (e.type === "highlight") return [{ d: smooth(e.points ?? []), fill: null, stroke: true, width: e.strokeWidth * 6 }];

  if (e.type === "line" || e.type === "arrow") {
    const pts = linearPath(e);
    if (pts.length < 2) return [];
    const last = pts.length - 1;
    return [
      { d: e.sketch && !e.bend ? rough(pts, false, e.seed) : polyline(pts), fill: null, stroke: true, dashed },
      ...head(e.startHead ?? "none", pts[0], pts[1], e.strokeWidth),
      ...head(e.endHead ?? "none", pts[last], pts[last - 1], e.strokeWidth),
    ];
  }

  const poly = outlinePoints(e);
  const radius = e.round ? Math.min(16, Math.min(e.w, e.h) * 0.2) : 0;
  const solid =
    e.type === "rectangle"
      ? roundedRect(0, 0, e.w, e.h, radius)
      : e.type === "ellipse"
        ? `M0 ${n(e.h / 2)}a${n(e.w / 2)} ${n(e.h / 2)} 0 1 0 ${n(e.w)} 0a${n(e.w / 2)} ${n(e.h / 2)} 0 1 0 ${n(-e.w)} 0Z`
        : polyline(poly, true);
  if (!e.sketch) return [{ d: solid, fill: e.fill !== "none" ? "fill" : null, stroke: true, dashed }];
  const paints: Paint[] = [];
  if (e.fill !== "none") paints.push({ d: solid, fill: "fill", stroke: false });
  paints.push({ d: rough(poly, true, e.seed), fill: null, stroke: true, dashed });
  return paints;
}

export const dashArray = (e: Element): number[] =>
  e.dash === "dashed" ? [e.strokeWidth * 4, e.strokeWidth * 3] : e.dash === "dotted" ? [0.1, e.strokeWidth * 2.5] : [];
