import { describe, expect, it } from "vitest";
import { recognize } from "../src/core/recognize";
import type { Point } from "../src/core/types";
import { random } from "./helpers";

type Pair = [number, number];
const around = (n: number, radius: (i: number) => number, step = 1): Pair[] =>
  Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + (i * step * 2 * Math.PI) / n;
    return [0.5 + (Math.cos(a) * radius(i)) / 2, 0.5 + (Math.sin(a) * radius(i)) / 2];
  });

const SHAPES: Record<string, { corners: Pair[]; expected: string }> = {
  rectangle: { corners: [[0, 0], [1, 0], [1, 1], [0, 1]], expected: "rectangle" },
  ellipse: { corners: around(40, () => 1), expected: "ellipse" },
  diamond: { corners: [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]], expected: "diamond" },
  triangle: { corners: [[0.5, 0], [1, 1], [0, 1]], expected: "triangle" },
  "triangle pointing down": { corners: [[0, 0], [1, 0], [0.5, 1]], expected: "triangle" },
  "right triangle": { corners: [[0, 0], [1, 1], [0, 1]], expected: "triangle" },
  star: { corners: around(10, (i) => (i % 2 ? 0.44 : 1)), expected: "star" },
  "star drawn as five lines": { corners: around(5, () => 1, 2), expected: "star" },
};

/** Draw like a person: uneven sides, wobble, a bit of tilt, and ends that don't quite meet. */
function doodle(corners: Pair[], seed: number): Point[] {
  const r = random(seed);
  const w = r.between(90, 280);
  const h = w * r.between(0.75, 1.25);
  const slop = corners.length > 12 ? 0.012 : 0.05;
  const start = r.int(corners.length);
  let path = [...corners.slice(start), ...corners.slice(0, start)].map(([x, y]) => ({
    x: (x + r.between(-slop, slop)) * w,
    y: (y + r.between(-slop, slop)) * h,
  }));
  if (r.next() < 0.5) path.reverse();
  path = [...path, { x: path[0].x + r.between(-7, 7), y: path[0].y + r.between(-7, 7) }];
  const tilt = r.between(-0.13, 0.13);
  const out: Point[] = [];
  for (let i = 1; i < path.length; i++) {
    const [a, b] = [path[i - 1], path[i]];
    const steps = Math.max(2, Math.round(Math.hypot(b.x - a.x, b.y - a.y) / 5));
    for (let s = 0; s <= steps; s++) {
      const x = a.x + ((b.x - a.x) * s) / steps + r.between(-1.2, 1.2);
      const y = a.y + ((b.y - a.y) * s) / steps + r.between(-1.2, 1.2);
      out.push({ x: x * Math.cos(tilt) - y * Math.sin(tilt), y: x * Math.sin(tilt) + y * Math.cos(tilt) });
    }
  }
  return out;
}

describe("smart shapes", () => {
  it.each(Object.entries(SHAPES))("recognizes a sloppy %s", (_, { corners, expected }) => {
    const hits = Array.from({ length: 100 }, (_, seed) => recognize(doodle(corners, seed))?.type === expected);
    expect(hits.filter(Boolean).length).toBeGreaterThanOrEqual(95);
  });

  const stroke = (...pairs: Pair[]): Point[] =>
    pairs.slice(1).flatMap(([x, y], i) =>
      Array.from({ length: 20 }, (_, s) => ({ x: pairs[i][0] + ((x - pairs[i][0]) * s) / 19, y: pairs[i][1] + ((y - pairs[i][1]) * s) / 19 })));

  it("tells lines from arrows", () => {
    expect(recognize(stroke([0, 0], [200, 6]))).toMatchObject({ type: "line", to: { x: 200, y: 0 } });
    expect(recognize(stroke([0, 0], [200, 0], [165, -25], [203, 2], [165, 25]))).toMatchObject({ type: "arrow" });
    expect(recognize(stroke([0, 0], [200, 0], [165, -25], [165, 25]))).toMatchObject({ type: "arrow" });
  });

  it.each<[string, Point[]]>([
    ["wave", Array.from({ length: 80 }, (_, i) => ({ x: i * 4, y: 40 * Math.sin(i / 4) }))],
    ["spiral", Array.from({ length: 120 }, (_, i) => ({ x: i * Math.cos(i / 8), y: i * Math.sin(i / 8) }))],
    ["figure eight", Array.from({ length: 120 }, (_, i) => ({ x: 120 * Math.sin(i / 19), y: 60 * Math.sin(i / 9.5) }))],
    ["dot", [{ x: 0, y: 0 }, { x: 1, y: 1 }]],
    ["check mark", stroke([0, 0], [40, 50], [140, -80])],
  ])("leaves a %s alone", (_, points) => {
    expect(recognize(points)).toBeNull();
  });
});
