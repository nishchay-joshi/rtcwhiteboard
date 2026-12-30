import { beforeAll, expect, it, vi } from "vitest";
import { layoutText, wrap } from "../src/canvas/text";
import { applyBindings } from "../src/core/bindings";
import { box } from "./helpers";

let measured = 0;
beforeAll(() => {
  // every character is half as wide as the font is high
  const context = { font: "", measureText: (s: string) => { measured += s.length; return { width: (s.length * parseFloat(/([\d.]+)px/.exec(context.font)![1])) / 2 }; } };
  vi.stubGlobal("document", { createElement: () => ({ getContext: () => context }) });
});

it("wraps at words, and breaks words that are too long", () => {
  expect(wrap("hello big world", "10px x", 50)).toEqual(["hello big", "world"]);
  expect(wrap("abcdefghijkl", "10px x", 25)).toEqual(["abcde", "fghij", "kl"]);
  expect(wrap("a\n\nb", "10px x", 50)).toEqual(["a", "", "b"]);
  expect(wrap("ab", "10px x", -5)).toEqual(["a", "b"]);
});

it("shrinks sticky notes to the largest size that fits", () => {
  const note = (text: string) => layoutText(box("s", { type: "sticky", w: 180, h: 180, text, fontSize: 40 }))!;
  expect(note("Hi").size).toBe(40);
  const long = note("some words ".repeat(20));
  expect(long.size).toBeLessThan(20);
  expect(long.lines.length * long.size * 1.3).toBeLessThanOrEqual(148);
});

it("stays quick on hostile text", () => {
  measured = 0;
  layoutText(box("s", { type: "sticky", w: 40, h: 40, text: "x".repeat(20_000), fontSize: 1000 }));
  expect(measured).toBeLessThan(20_000_000);
});

it("survives connectors without points", () => {
  const line = box("l", { type: "arrow", points: [], startBind: "a", text: "hi" });
  expect(() => [applyBindings([box("a"), line]), layoutText(line)]).not.toThrow();
});
