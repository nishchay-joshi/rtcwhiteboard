import type { Element } from "./types";
import { aabb, boundsOfElements } from "./geometry";
import { uid } from "./elements";
import { nextZ } from "./store";

/** Selecting any member of a group selects all of it. */
export function withGroups(elements: Element[], ids: string[]): string[] {
  const set = new Set(ids);
  const groups = new Set(elements.filter((e) => set.has(e.id) && e.groupId).map((e) => e.groupId));
  return elements.filter((e) => set.has(e.id) || (e.groupId && groups.has(e.groupId))).map((e) => e.id);
}

/** Fresh ids, with bindings and groups re-pointed at the copies. */
export function cloneElements(source: Element[], dx: number, dy: number, z: number): Element[] {
  const ids = new Map(source.map((e) => [e.id, uid()]));
  const groups = new Map<string, string>();
  return source.map((e, i) => {
    let groupId = e.groupId;
    if (groupId) {
      if (!groups.has(groupId)) groups.set(groupId, uid());
      groupId = groups.get(groupId);
    }
    return {
      ...e,
      id: ids.get(e.id)!,
      x: e.x + dx,
      y: e.y + dy,
      z: z + i,
      groupId,
      startBind: e.startBind && ids.get(e.startBind),
      endBind: e.endBind && ids.get(e.endBind),
    };
  });
}

export const duplicate = (elements: Element[], ids: string[], offset = 24) =>
  cloneElements(elements.filter((e) => ids.includes(e.id)), offset, offset, nextZ(elements));

export type ZMove = "front" | "back" | "forward" | "backward";

export function reorder(elements: Element[], ids: string[], move: ZMove): Element[] {
  const set = new Set(ids);
  let next = [...elements];
  if (move === "front" || move === "back") {
    const picked = next.filter((e) => set.has(e.id));
    const rest = next.filter((e) => !set.has(e.id));
    next = move === "front" ? [...rest, ...picked] : [...picked, ...rest];
  } else {
    const dir = move === "forward" ? 1 : -1;
    const start = dir === 1 ? next.length - 2 : 1;
    for (let i = start; i >= 0 && i < next.length; i -= dir) {
      if (set.has(next[i].id) && !set.has(next[i + dir].id)) [next[i], next[i + dir]] = [next[i + dir], next[i]];
    }
  }
  return next.map((e, i) => (e.z === i + 1 ? e : { ...e, z: i + 1 }));
}

/** Groups move as one unit in align and distribute. */
function units(elements: Element[], ids: string[]) {
  const map = new Map<string, Element[]>();
  for (const e of elements) {
    if (!ids.includes(e.id) || e.locked) continue;
    const key = e.groupId ?? e.id;
    map.set(key, [...(map.get(key) ?? []), e]);
  }
  return [...map.values()].map((members) => ({ members, box: boundsOfElements(members)! }));
}

function shift(elements: Element[], moves: Map<string, { x: number; y: number }>) {
  return elements.map((e) => {
    const m = moves.get(e.id);
    return m && (m.x || m.y) ? { ...e, x: e.x + m.x, y: e.y + m.y } : e;
  });
}

export type AlignMode = "left" | "center" | "right" | "top" | "middle" | "bottom";

export function align(elements: Element[], ids: string[], mode: AlignMode): Element[] {
  const list = units(elements, ids);
  const all = boundsOfElements(list.flatMap((u) => u.members));
  if (!all) return elements;
  const moves = new Map<string, { x: number; y: number }>();
  for (const { members, box } of list) {
    const x =
      mode === "left" ? all.x - box.x
      : mode === "center" ? all.x + all.w / 2 - (box.x + box.w / 2)
      : mode === "right" ? all.x + all.w - (box.x + box.w)
      : 0;
    const y =
      mode === "top" ? all.y - box.y
      : mode === "middle" ? all.y + all.h / 2 - (box.y + box.h / 2)
      : mode === "bottom" ? all.y + all.h - (box.y + box.h)
      : 0;
    members.forEach((e) => moves.set(e.id, { x, y }));
  }
  return shift(elements, moves);
}

export function distribute(elements: Element[], ids: string[], axis: "x" | "y"): Element[] {
  const size = axis === "x" ? "w" : "h";
  const list = units(elements, ids).sort((a, b) => a.box[axis] - b.box[axis]);
  if (list.length < 3) return elements;
  const first = list[0].box;
  const last = list[list.length - 1].box;
  const used = list.reduce((sum, u) => sum + u.box[size], 0);
  const gap = (last[axis] + last[size] - first[axis] - used) / (list.length - 1);
  let cursor = first[axis];
  const moves = new Map<string, { x: number; y: number }>();
  for (const { members, box } of list) {
    const d = cursor - box[axis];
    members.forEach((e) => moves.set(e.id, { x: axis === "x" ? d : 0, y: axis === "y" ? d : 0 }));
    cursor += box[size] + gap;
  }
  return shift(elements, moves);
}

/** Auto-layout: tidy the selection into a grid. */
export function tidy(elements: Element[], ids: string[]): Element[] {
  const list = units(elements, ids).sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const all = boundsOfElements(list.flatMap((u) => u.members));
  if (!all || list.length < 2) return elements;
  const cols = Math.ceil(Math.sqrt(list.length));
  const cw = Math.max(...list.map((u) => u.box.w)) + 24;
  const ch = Math.max(...list.map((u) => u.box.h)) + 24;
  const moves = new Map<string, { x: number; y: number }>();
  list.forEach(({ members, box }, i) => {
    const d = { x: all.x + (i % cols) * cw - box.x, y: all.y + Math.floor(i / cols) * ch - box.y };
    members.forEach((e) => moves.set(e.id, d));
  });
  return shift(elements, moves);
}

export const flip = (elements: Element[], ids: string[], axis: "x" | "y"): Element[] => {
  const all = boundsOfElements(elements.filter((e) => ids.includes(e.id)));
  if (!all) return elements;
  return elements.map((e) => {
    if (!ids.includes(e.id) || e.locked) return e;
    const box = aabb(e);
    const d = axis === "x" ? 2 * all.x + all.w - 2 * box.x - box.w : 2 * all.y + all.h - 2 * box.y - box.h;
    return {
      ...e,
      x: axis === "x" ? e.x + d : e.x,
      y: axis === "y" ? e.y + d : e.y,
      rot: -e.rot,
      points: e.points?.map((p) => (axis === "x" ? { x: e.w - p.x, y: p.y } : { x: p.x, y: e.h - p.y })),
      bend: e.bend && (axis === "x" ? { x: -e.bend.x, y: e.bend.y } : { x: e.bend.x, y: -e.bend.y }),
    };
  });
};
