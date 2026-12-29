import type { Point, ShapeKind } from "./types";
import { boundsOfPoints, dist, segmentDistance } from "./geometry";

export type Recognized = { type: ShapeKind } | { type: "line" } | null;

function simplify(pts: Point[], eps: number): Point[] {
  if (pts.length < 3) return pts;
  let index = 0;
  let far = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = segmentDistance(pts[i], pts[0], pts[pts.length - 1]);
    if (d > far) {
      far = d;
      index = i;
    }
  }
  if (far <= eps) return [pts[0], pts[pts.length - 1]];
  return [...simplify(pts.slice(0, index + 1), eps).slice(0, -1), ...simplify(pts.slice(index), eps)];
}

/** Turn a rough doodle into the shape the user probably meant. */
export function recognize(pts: Point[]): Recognized {
  if (pts.length < 6) return null;
  const b = boundsOfPoints(pts);
  const diag = Math.hypot(b.w, b.h);
  if (diag < 24) return null;
  const first = pts[0];
  const last = pts[pts.length - 1];
  const length = pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1], p) : 0), 0);

  if (dist(first, last) > diag * 0.25) {
    return dist(first, last) / length > 0.94 ? { type: "line" } : null;
  }

  // shoelace area relative to the bounding box separates the families
  const area = Math.abs(pts.reduce((s, p, i) => {
    const q = pts[(i + 1) % pts.length];
    return s + p.x * q.y - q.x * p.y;
  }, 0)) / 2;
  const fill = area / (b.w * b.h || 1);
  const corners = simplify(pts, diag * 0.07);
  if (dist(corners[0], corners[corners.length - 1]) < diag * 0.2) corners.pop();

  if (fill > 0.83) return { type: "rectangle" };
  if (fill > 0.64) return { type: corners.length === 6 ? "hexagon" : "ellipse" };
  if (fill < 0.4) return { type: "star" };
  // diamonds touch the middle of every side; triangles have two corners on one edge
  const nearMid = (p: Point) =>
    Math.min(
      dist(p, { x: b.x + b.w / 2, y: b.y }),
      dist(p, { x: b.x + b.w / 2, y: b.y + b.h }),
      dist(p, { x: b.x, y: b.y + b.h / 2 }),
      dist(p, { x: b.x + b.w, y: b.y + b.h / 2 }),
    ) < diag * 0.16;
  return { type: corners.length >= 4 && corners.every(nearMid) ? "diamond" : "triangle" };
}
