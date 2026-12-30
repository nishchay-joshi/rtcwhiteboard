import { DEFAULT_STYLE, makeElement } from "../src/core/elements";
import type { Element } from "../src/core/types";

export const box = (id: string, patch: Partial<Element> = {}): Element =>
  makeElement("rectangle", DEFAULT_STYLE, { id, x: 0, y: 0, w: 100, h: 80, z: 1, seed: 1, ...patch });

/** Small seeded random generator, so failures can be repeated. */
export function random(seed: number) {
  let s = seed;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const between = (a: number, b: number) => a + (b - a) * next();
  return { next, between, int: (n: number) => Math.floor(next() * n), pick: <T>(list: T[]): T => list[Math.floor(next() * list.length)] };
}
