import type { Bounds, Element, Point, ShapeKind } from "./types";
import { boundsOfPoints, dist, outlinePoints, rotate, segmentDistance } from "./geometry";

export type Recognized =
  | { type: ShapeKind; box: Bounds; rot: number }
  | { type: "line" | "arrow"; from: Point; to: Point }
  | null;

/** Average gap between doodle and ideal outline, relative to size, above which we leave the ink alone. */
const MAX_ERROR = 0.075;
const SAMPLES = 72;

/** Evenly spaced points, so slow and fast parts of the stroke count the same. */
function resample(pts: Point[], count: number): Point[] {
  const total = pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1], p) : 0), 0);
  const step = total / (count - 1);
  const out = [pts[0]];
  let need = step;
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1];
    let len = dist(a, pts[i]);
    while (len >= need && len > 0 && out.length < count - 1) {
      const t = need / len;
      a = { x: a.x + (pts[i].x - a.x) * t, y: a.y + (pts[i].y - a.y) * t };
      out.push(a);
      len -= need;
      need = step;
    }
    need -= len;
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Cut the tails where the ends cross or overshoot each other. */
function closeLoop(pts: Point[]): { loop: Point[]; gap: number } {
  const reach = Math.floor(pts.length * 0.16);
  let best = { i: 0, j: pts.length - 1, score: Infinity };
  for (let i = 0; i <= reach; i++)
    for (let j = pts.length - 1; j >= pts.length - 1 - reach; j--) {
      // trimming is only worth it when it clearly closes the gap
      const score = dist(pts[i], pts[j]) + (i + pts.length - 1 - j) * 0.15 * dist(pts[0], pts[1]);
      if (score < best.score) best = { i, j, score };
    }
  return { loop: pts.slice(best.i, best.j + 1), gap: dist(pts[best.i], pts[best.j]) };
}

type Candidate = { type: ShapeKind; turns: number; outline: Point[]; penalty: number };

const unit = (type: ShapeKind) => outlinePoints({ type, w: 1, h: 1 } as Element);

const turn = (pts: Point[], turns: number) =>
  pts.map((p) => rotate(p, { x: 0.5, y: 0.5 }, (turns * Math.PI) / 2));

/** Stretch to fill the unit square: that is how the doodle's bounding box sees it. */
function normalize(pts: Point[], b = boundsOfPoints(pts)): Point[] {
  return pts.map((p) => ({ x: (p.x - b.x) / (b.w || 1), y: (p.y - b.y) / (b.h || 1) }));
}

/** The five-line star most people draw without lifting the pen. */
const pentagram = [0, 4, 8, 2, 6].map((i) => unit("star")[i]);

const CANDIDATES: Candidate[] = [
  { type: "rectangle", turns: 0, outline: unit("rectangle"), penalty: 0 },
  { type: "ellipse", turns: 0, outline: unit("ellipse"), penalty: 0 },
  { type: "diamond", turns: 0, outline: unit("diamond"), penalty: 0 },
  ...[0, 1, 2, 3].map((turns) => ({ type: "triangle" as const, turns, outline: turn(unit("triangle"), turns), penalty: 0 })),
  // lopsided and right-angled ones: the apex leans, or sits right above a corner
  ...[0, 1, 2, 3].flatMap((turns) => [0, 0.22, 0.78, 1].map((apex) => ({
    type: "triangle" as const, turns, penalty: 0.002,
    outline: turn([{ x: apex, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }], turns),
  }))),
  // a wobbly circle can pass for a hexagon, so a hexagon has to earn it
  ...[0, 1].map((turns) => ({ type: "hexagon" as const, turns, outline: normalize(turn(unit("hexagon"), turns)), penalty: 0.003 })),
  ...[0, 2].flatMap((turns) => [
    { type: "star" as const, turns, outline: normalize(turn(unit("star"), turns)), penalty: 0 },
    { type: "star" as const, turns, outline: normalize(turn(pentagram, turns)), penalty: 0 },
  ]),
];

/** Squared distance to a closed polygon. Runs a few hundred thousand times per doodle, hence the plain maths. */
function toOutline(p: Point, poly: Point[]): number {
  let best = Infinity;
  let a = poly[poly.length - 1];
  for (const b of poly) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const px = p.x - a.x;
    const py = p.y - a.y;
    const len = dx * dx + dy * dy;
    let t = len ? (px * dx + py * dy) / len : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const ex = px - t * dx;
    const ey = py - t * dy;
    const d = ex * ex + ey * ey;
    if (d < best) best = d;
    a = b;
  }
  return best;
}

/** Both directions matter: stray ink, and parts of the shape that were never drawn. */
function fitError(pts: Point[], outline: Point[], samples: Point[]): number {
  const rms = (list: Point[], poly: Point[]) =>
    Math.sqrt(list.reduce((s, p) => s + toOutline(p, poly), 0) / list.length);
  return (rms(pts, outline) + rms(samples, pts)) / 2;
}

const outlineSamples = CANDIDATES.map((c) => resample([...c.outline, c.outline[0]], 40));

function recognizeLinear(pts: Point[], length: number): Recognized {
  const start = pts[0];
  const end = pts[pts.length - 1];
  const straight = (list: Point[]) => {
    const a = list[0];
    const b = list[list.length - 1];
    return Math.max(...list.map((p) => segmentDistance(p, a, b))) / (dist(a, b) || 1);
  };
  if (straight(pts) < 0.09 && dist(start, end) / length > 0.88) return { type: "line", from: start, to: snapAxis(start, end) };

  // arrow in one stroke: a straight shaft, then barbs on both sides of the tip
  const away = pts.map((p) => dist(start, p));
  // the first time the pen gets there: it often comes back to the tip between barbs
  let tip = away.findIndex((d) => d > Math.max(...away) * 0.92);
  while (away[tip + 1] > away[tip]) tip++;
  const shaft = dist(start, pts[tip]);
  const barbs = pts.slice(tip);
  if (tip < 4 || barbs.length < 4 || straight(pts.slice(0, tip + 1)) > 0.1) return null;
  const dir = { x: (pts[tip].x - start.x) / shaft, y: (pts[tip].y - start.y) / shaft };
  const side = barbs.map((p) => (p.x - pts[tip].x) * dir.y - (p.y - pts[tip].y) * dir.x);
  const compact = barbs.every((p) => dist(p, pts[tip]) < shaft * 0.6);
  return compact && Math.min(...side) < -shaft * 0.04 && Math.max(...side) > shaft * 0.04
    ? { type: "arrow", from: start, to: snapAxis(start, pts[tip]) }
    : null;
}

/** Almost horizontal or vertical means horizontal or vertical. */
function snapAxis(a: Point, b: Point): Point {
  const dx = Math.abs(b.x - a.x);
  const dy = Math.abs(b.y - a.y);
  if (dy < dx * 0.08) return { x: b.x, y: a.y };
  if (dx < dy * 0.08) return { x: a.x, y: b.y };
  return b;
}

/** Turn a rough doodle into the shape the user meant, or null to keep the ink. */
export function recognize(raw: Point[]): Recognized {
  if (raw.length < 5) return null;
  const size = boundsOfPoints(raw);
  const diag = Math.hypot(size.w, size.h);
  if (diag < 20) return null;
  const pts = resample(raw, SAMPLES);
  const length = pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1], p) : 0), 0);

  const linear = recognizeLinear(pts, length);
  if (linear) return linear;

  const { loop, gap } = closeLoop(pts);
  if (gap > diag * 0.3) return null;

  const center = { x: size.x + size.w / 2, y: size.y + size.h / 2 };
  let found: { c: Candidate; box: Bounds; error: number; score: number } | null = null;
  let shortlist = CANDIDATES.map((c, i) => ({ c, i, score: Infinity }));
  // nobody draws perfectly level, so try undoing a small tilt on whatever looked plausible
  for (const deg of [0, -5, 5, -10, 10, -15, 15]) {
    const level = deg ? loop.map((p) => rotate(p, center, (deg * Math.PI) / 180)) : loop;
    const box = boundsOfPoints(level);
    if (Math.min(box.w, box.h) < diag * 0.06) return null;
    const norm = normalize(level, box);
    for (const entry of shortlist) {
      const { c, i } = entry;
      const error = fitError(norm, c.outline, outlineSamples[i]);
      const score = error + c.penalty + Math.abs(deg) * 0.0004;
      entry.score = Math.min(entry.score, score);
      if (!found || score < found.score) found = { c, box, score, error };
    }
    if (!deg) shortlist = shortlist.sort((a, b) => a.score - b.score).slice(0, 8);
  }
  if (!found || found.error > MAX_ERROR) return null;

  const mid = { x: found.box.x + found.box.w / 2, y: found.box.y + found.box.h / 2 };
  let { w, h } = found.box;
  // nearly square means square, nearly round means round
  if (Math.abs(w - h) < Math.max(w, h) * 0.14) w = h = (w + h) / 2;
  if (found.c.turns % 2) [w, h] = [h, w];
  return {
    type: found.c.type,
    box: { x: mid.x - w / 2, y: mid.y - h / 2, w, h },
    rot: (found.c.turns * Math.PI) / 2,
  };
}
