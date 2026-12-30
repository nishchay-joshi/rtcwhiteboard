import type { Element, Point } from "./types";
import { isLinear, isShape } from "./elements";
import { centerOf, edgePoint, hitElement, refit, toLocal, toWorld } from "./geometry";

export const isBindable = (e: Element) => isShape(e.type) || ["sticky", "text", "image", "frame"].includes(e.type);

export function bindTargetAt(elements: Element[], p: Point, tol: number, ignore?: string): Element | undefined {
  for (let i = elements.length - 1; i >= 0; i--) {
    const e = elements[i];
    if (e.id === ignore || e.locked || e.type === "frame" || !isBindable(e)) continue;
    if (hitElement(e, p, tol)) return e;
  }
  return undefined;
}

const same = (a: Point, b: Point) => Math.abs(a.x - b.x) < 0.01 && Math.abs(a.y - b.y) < 0.01;

/** Re-attach bound arrow ends to their targets. Returns the input array if nothing moved. */
export function applyBindings(elements: Element[]): Element[] {
  if (!elements.some((e) => e.startBind || e.endBind)) return elements;
  const byId = new Map(elements.map((e) => [e.id, e]));
  let changed = false;
  const next = elements.map((e) => {
    if (!isLinear(e) || !(e.startBind || e.endBind) || !e.points || e.points.length < 2) return e;
    const startTarget = e.startBind ? byId.get(e.startBind) : undefined;
    const endTarget = e.endBind ? byId.get(e.endBind) : undefined;
    const world = e.points.map((p) => toWorld(e, p));
    let a = world[0];
    let b = world[world.length - 1];
    const mid = e.bend ? { x: (a.x + b.x) / 2 + e.bend.x, y: (a.y + b.y) / 2 + e.bend.y } : null;
    const aimA = mid ?? (endTarget ? centerOf(endTarget) : b);
    const aimB = mid ?? (startTarget ? centerOf(startTarget) : a);
    if (startTarget) a = edgePoint(startTarget, aimA, 6);
    if (endTarget) b = edgePoint(endTarget, aimB, 6);

    const lost = (e.startBind && !startTarget) || (e.endBind && !endTarget);
    if (!lost && same(a, world[0]) && same(b, world[world.length - 1])) return e;
    changed = true;
    const moved = refit(e, [toLocal(e, a), toLocal(e, b)]);
    return { ...moved, startBind: startTarget?.id, endBind: endTarget?.id };
  });
  return changed ? next : elements;
}
