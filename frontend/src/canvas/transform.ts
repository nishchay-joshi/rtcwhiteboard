import type { Bounds, Element, Point } from "../core/types";
import { centerOf, rotate, toLocal, toWorld } from "../core/geometry";
import { fitText } from "./text";

export type HandleId = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "rotate" | "start" | "end" | "bend";

export const HANDLE_DIRS: Partial<Record<HandleId, [number, number]>> = {
  nw: [-1, -1], n: [0, -1], ne: [1, -1], e: [1, 0], se: [1, 1], s: [0, 1], sw: [-1, 1], w: [-1, 0],
};

const fontSize = (size: number) => Math.min(1000, Math.max(6, size));

const scalePoints = (pts: Point[] | undefined, sx: number, sy: number, w: number, h: number) =>
  pts?.map((p) => ({ x: sx < 0 ? w + p.x * sx : p.x * sx, y: sy < 0 ? h + p.y * sy : p.y * sy }));

/** Resize one element in its own (possibly rotated) frame. */
export function resizeSingle(e: Element, handle: HandleId, world: Point, keepRatio: boolean, fromCenter: boolean): Element {
  const [hx, hy] = HANDLE_DIRS[handle]!;
  const p = toLocal(e, world);
  const anchor = {
    x: fromCenter || !hx ? e.w / 2 : hx < 0 ? e.w : 0,
    y: fromCenter || !hy ? e.h / 2 : hy < 0 ? e.h : 0,
  };
  const spanX = (fromCenter ? e.w / 2 : e.w) * hx;
  const spanY = (fromCenter ? e.h / 2 : e.h) * hy;
  let sx = hx && spanX ? (p.x - anchor.x) / spanX : 1;
  let sy = hy && spanY ? (p.y - anchor.y) / spanY : 1;

  const uniform = keepRatio || e.type === "stamp" || (e.type === "image" && hx && hy) || (e.type === "text" && !(hx && !hy));
  if (uniform) {
    const s = !hy ? Math.abs(sx) : !hx ? Math.abs(sy) : Math.max(Math.abs(sx), Math.abs(sy));
    sx = s * (sx < 0 ? -1 : 1);
    sy = s * (sy < 0 ? -1 : 1);
  }
  // never collapse to nothing
  const clamp = (s: number, size: number) => (size && Math.abs(s * size) < 8 ? (8 / size) * (s < 0 ? -1 : 1) : s);
  sx = clamp(sx, e.w);
  sy = clamp(sy, e.h);

  const x0 = anchor.x - anchor.x * sx;
  const x1 = anchor.x + (e.w - anchor.x) * sx;
  const y0 = anchor.y - anchor.y * sy;
  const y1 = anchor.y + (e.h - anchor.y) * sy;
  const w = Math.abs(x1 - x0);
  const h = Math.abs(y1 - y0);
  const c = toWorld(e, { x: (x0 + x1) / 2, y: (y0 + y1) / 2 });
  let next: Element = { ...e, x: c.x - w / 2, y: c.y - h / 2, w, h };
  if (e.points) {
    next.points = scalePoints(e.points, sx, sy, w, h);
    next.bend = e.bend && { x: e.bend.x * sx, y: e.bend.y * sy };
  }
  if (e.type === "text") {
    if (hx && !hy && !keepRatio) next = fitText({ ...next, autoWidth: false });
    else {
      next = fitText({ ...next, fontSize: fontSize(e.fontSize * Math.abs(sy)), w: e.w * Math.abs(sx) });
      next = { ...next, x: c.x - next.w / 2, y: c.y - next.h / 2 };
    }
  }
  return next;
}

/** Scale a set of elements about a corner or edge of their shared bounds. */
export function resizeMany(list: Element[], box: Bounds, handle: HandleId, p: Point, keepRatio: boolean, fromCenter: boolean) {
  const [hx, hy] = HANDLE_DIRS[handle]!;
  const mid = centerOf(box);
  const anchor = {
    x: fromCenter || !hx ? mid.x : hx < 0 ? box.x + box.w : box.x,
    y: fromCenter || !hy ? mid.y : hy < 0 ? box.y + box.h : box.y,
  };
  const spanX = (fromCenter ? box.w / 2 : box.w) * hx;
  const spanY = (fromCenter ? box.h / 2 : box.h) * hy;
  let sx = hx && spanX ? (p.x - anchor.x) / spanX : 1;
  let sy = hy && spanY ? (p.y - anchor.y) / spanY : 1;
  // shearing a rotated element is not representable, so those scale uniformly
  if (keepRatio || list.some((e) => e.rot || e.type === "text" || e.type === "stamp")) {
    const s = !hy ? Math.abs(sx) : !hx ? Math.abs(sy) : Math.max(Math.abs(sx), Math.abs(sy));
    sx = s * (sx < 0 ? -1 : 1);
    sy = s * (sy < 0 ? -1 : 1);
  }
  if (Math.abs(sx) < 0.05) sx = 0.05;
  if (Math.abs(sy) < 0.05) sy = 0.05;

  return new Map(
    list.map((e) => {
      const c = centerOf(e);
      const nc = { x: anchor.x + (c.x - anchor.x) * sx, y: anchor.y + (c.y - anchor.y) * sy };
      const w = e.w * Math.abs(sx);
      const h = e.h * Math.abs(sy);
      let next: Element = {
        ...e, x: nc.x - w / 2, y: nc.y - h / 2, w, h,
        rot: sx * sy < 0 ? -e.rot : e.rot,
        points: scalePoints(e.points, sx, sy, w, h),
        bend: e.bend && { x: e.bend.x * sx, y: e.bend.y * sy },
      };
      if (e.type === "text") {
        next = fitText({ ...next, fontSize: fontSize(e.fontSize * Math.abs(sy)) });
        next = { ...next, x: nc.x - next.w / 2, y: nc.y - next.h / 2 };
      }
      return [e.id, next];
    }),
  );
}

export function rotateMany(list: Element[], pivot: Point, delta: number) {
  return new Map(
    list.map((e) => {
      const c = rotate(centerOf(e), pivot, delta);
      return [e.id, { ...e, x: c.x - e.w / 2, y: c.y - e.h / 2, rot: e.rot + delta } as Element];
    }),
  );
}
