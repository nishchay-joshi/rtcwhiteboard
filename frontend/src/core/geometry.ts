import type { Bounds, Element, Point } from "./types";
import { isFreehand, isLinear } from "./elements";

export const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
export const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

export function rotate(p: Point, c: Point, angle: number): Point {
  if (!angle) return p;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = p.x - c.x;
  const dy = p.y - c.y;
  return { x: c.x + dx * cos - dy * sin, y: c.y + dx * sin + dy * cos };
}

export const centerOf = (b: Bounds): Point => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

export const toWorld = (e: Element, local: Point): Point =>
  rotate({ x: e.x + local.x, y: e.y + local.y }, centerOf(e), e.rot);

export const toLocal = (e: Element, world: Point): Point => {
  const p = rotate(world, centerOf(e), -e.rot);
  return { x: p.x - e.x, y: p.y - e.y };
};

export function boundsOfPoints(points: Point[]): Bounds {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    minX = Math.min(minX, p.x);
    minY = Math.min(minY, p.y);
    maxX = Math.max(maxX, p.x);
    maxY = Math.max(maxY, p.y);
  }
  if (!points.length) return { x: 0, y: 0, w: 0, h: 0 };
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

/** Move x/y/w/h so they hug `points` (local coords) without the shape moving on screen. */
export function refit(e: Element, points: Point[], bend = e.bend): Element {
  const b = boundsOfPoints(points);
  const oldCenter = centerOf(e);
  const newCenter = rotate({ x: e.x + b.x + b.w / 2, y: e.y + b.y + b.h / 2 }, oldCenter, e.rot);
  return {
    ...e,
    x: newCenter.x - b.w / 2,
    y: newCenter.y - b.h / 2,
    w: b.w,
    h: b.h,
    points: points.map((p) => ({ x: p.x - b.x, y: p.y - b.y })),
    bend,
  };
}

/** Sampled local polyline for a line/arrow, following its bend. */
export function linearPath(e: Element): Point[] {
  const pts = e.points ?? [];
  if (pts.length < 2 || !e.bend) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  // quadratic control point that makes the curve pass through mid + bend
  const c = { x: (a.x + b.x) / 2 + e.bend.x * 2, y: (a.y + b.y) / 2 + e.bend.y * 2 };
  return Array.from({ length: 25 }, (_, i) => {
    const t = i / 24;
    const u = 1 - t;
    return {
      x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
      y: u * u * a.y + 2 * u * t * c.y + t * t * b.y,
    };
  });
}

/** Local polygon outline of a box-like element. */
export function outlinePoints(e: Element): Point[] {
  const { w, h } = e;
  switch (e.type) {
    case "diamond":
      return [{ x: w / 2, y: 0 }, { x: w, y: h / 2 }, { x: w / 2, y: h }, { x: 0, y: h / 2 }];
    case "triangle":
      return [{ x: w / 2, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
    case "hexagon":
      return [
        { x: w * 0.25, y: 0 }, { x: w * 0.75, y: 0 }, { x: w, y: h / 2 },
        { x: w * 0.75, y: h }, { x: w * 0.25, y: h }, { x: 0, y: h / 2 },
      ];
    case "star":
      return Array.from({ length: 10 }, (_, i) => {
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const r = i % 2 ? 0.44 : 1;
        return { x: w / 2 + (Math.cos(a) * r * w) / 2, y: h / 2 + (Math.sin(a) * r * h) / 2 };
      });
    case "ellipse":
      return Array.from({ length: 48 }, (_, i) => {
        const a = (i / 48) * Math.PI * 2;
        return { x: w / 2 + (Math.cos(a) * w) / 2, y: h / 2 + (Math.sin(a) * h) / 2 };
      });
    default:
      return [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
  }
}

export function segmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

function polylineDistance(p: Point, pts: Point[], closed: boolean): number {
  let best = pts.length === 1 ? dist(p, pts[0]) : Infinity;
  for (let i = 1; i < pts.length; i++) best = Math.min(best, segmentDistance(p, pts[i - 1], pts[i]));
  if (closed && pts.length > 2) best = Math.min(best, segmentDistance(p, pts[pts.length - 1], pts[0]));
  return best;
}

export function pointInPolygon(p: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** "exact" = on visible paint; "inside" = within a hollow shape; null = miss. */
export function hitElement(e: Element, world: Point, tol: number): "exact" | "inside" | null {
  const p = toLocal(e, world);
  const reach = tol + e.strokeWidth / 2;
  if (p.x < -reach - 40 || p.y < -reach - 40 || p.x > e.w + reach + 40 || p.y > e.h + reach + 40) {
    if (!(isLinear(e) && e.bend)) return null;
  }
  if (isLinear(e)) return polylineDistance(p, linearPath(e), false) <= reach + 2 ? "exact" : null;
  if (isFreehand(e)) {
    const extra = e.type === "highlight" ? e.strokeWidth * 3 : 0;
    return polylineDistance(p, e.points ?? [], false) <= reach + extra + 2 ? "exact" : null;
  }
  const inBox = p.x >= -tol && p.y >= -tol && p.x <= e.w + tol && p.y <= e.h + tol;
  if (e.type === "text" || e.type === "sticky" || e.type === "image" || e.type === "stamp") {
    return inBox ? "exact" : null;
  }
  if (e.type === "frame") {
    const onTitle = p.x >= 0 && p.x <= e.w && p.y >= -24 - tol && p.y < 0;
    return onTitle || polylineDistance(p, outlinePoints(e), true) <= tol + 3 ? "exact" : null;
  }
  const poly = outlinePoints(e);
  if (polylineDistance(p, poly, true) <= reach + 2) return "exact";
  if (!pointInPolygon(p, poly)) return null;
  return e.fill !== "none" || e.text ? "exact" : "inside";
}

export function topHit(elements: Element[], world: Point, tol: number): Element | null {
  let hollow: Element | null = null;
  for (let i = elements.length - 1; i >= 0; i--) {
    const hit = hitElement(elements[i], world, tol);
    if (hit === "exact") {
      // a hollow shape drawn above should not steal clicks from paint beneath it
      return elements[i];
    }
    if (hit === "inside" && !hollow) hollow = elements[i];
  }
  return hollow;
}

/** Axis-aligned world bounds, rotation and bend included. */
export function aabb(e: Element): Bounds {
  const local = isLinear(e) ? linearPath(e) : isFreehand(e) ? (e.points ?? []) : outlinePoints({ ...e, type: "rectangle" });
  return boundsOfPoints(local.map((p) => toWorld(e, p)));
}

export function unionBounds(list: Bounds[]): Bounds | null {
  if (!list.length) return null;
  return boundsOfPoints(list.flatMap((b) => [{ x: b.x, y: b.y }, { x: b.x + b.w, y: b.y + b.h }]));
}

export const boundsOfElements = (list: Element[]) => unionBounds(list.map(aabb));

export const intersects = (a: Bounds, b: Bounds) =>
  a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;

export const containsBounds = (outer: Bounds, inner: Bounds) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

/** Where the ray from the centre of `e` towards `to` leaves its outline, pushed out by `gap`. */
export function edgePoint(e: Element, to: Point, gap: number): Point {
  const c = centerOf(e);
  const target = toLocal(e, to);
  const from = { x: e.w / 2, y: e.h / 2 };
  const d = sub(target, from);
  const len = Math.hypot(d.x, d.y);
  if (!len) return c;
  const poly = outlinePoints(e);
  let best = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const s = sub(poly[(i + 1) % poly.length], a);
    const den = d.x * s.y - d.y * s.x;
    if (!den) continue;
    const t = ((a.x - from.x) * s.y - (a.y - from.y) * s.x) / den;
    const u = ((a.x - from.x) * d.y - (a.y - from.y) * d.x) / den;
    if (t > 0 && u >= -1e-6 && u <= 1 + 1e-6) best = Math.max(best, t);
  }
  const scale = best + gap / len;
  return toWorld(e, { x: from.x + d.x * scale, y: from.y + d.y * scale });
}
