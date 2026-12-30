import type { Bounds, Point } from "../core/types";

export type Guide = { from: Point; to: Point };

/** Nudge a moving box so its edges and centres line up with its neighbours. */
export function snapBox(box: Bounds, others: Bounds[], threshold: number): { dx: number; dy: number; guides: Guide[] } {
  const marks = (start: number, size: number) => [start, start + size / 2, start + size];
  const find = (axis: "x" | "y") => {
    const size = axis === "x" ? "w" : "h";
    let best: { delta: number; at: number; other: Bounds } | null = null;
    for (const other of others)
      for (const target of marks(other[axis], other[size]))
        for (const own of marks(box[axis], box[size])) {
          const delta = target - own;
          if (Math.abs(delta) <= threshold && (!best || Math.abs(delta) < Math.abs(best.delta)))
            best = { delta, at: target, other };
        }
    return best;
  };
  const x = find("x");
  const y = find("y");
  const dx = x?.delta ?? 0;
  const dy = y?.delta ?? 0;
  const guides: Guide[] = [];
  if (x)
    guides.push({
      from: { x: x.at, y: Math.min(box.y + dy, x.other.y) },
      to: { x: x.at, y: Math.max(box.y + dy + box.h, x.other.y + x.other.h) },
    });
  if (y)
    guides.push({
      from: { x: Math.min(box.x + dx, y.other.x), y: y.at },
      to: { x: Math.max(box.x + dx + box.w, y.other.x + y.other.w), y: y.at },
    });
  return { dx, dy, guides };
}
