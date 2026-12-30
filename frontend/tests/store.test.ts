import { describe, expect, it } from "vitest";
import { reduce, BoardStore, type Op } from "../src/core/store";
import { resolve, toWire } from "../src/core/wire";
import { refit } from "../src/core/geometry";
import { box } from "./helpers";

const find = (s: BoardStore, id: string) => s.getSnapshot().elements.find((e) => e.id === id);

describe("undo", () => {
  it("treats a whole drag as one step", () => {
    const s = new BoardStore();
    s.change(() => [box("a")]);
    for (let x = 1; x <= 30; x++) s.preview((all) => all.map((e) => ({ ...e, x })));
    s.commit();
    expect(find(s, "a")!.x).toBe(30);
    s.undo();
    expect(find(s, "a")!.x).toBe(0);
    s.redo();
    expect(find(s, "a")!.x).toBe(30);
  });

  it("keeps what others did to the same shape in the meantime", () => {
    const s = new BoardStore();
    s.change(() => [box("a")]);
    s.change((all) => all.map((e) => ({ ...e, x: 50 })));
    const doc = s.getSnapshot().doc;
    s.replace(reduce(doc, resolve(doc, [{ k: "set", p: "page-1", id: "a", f: { fill: "#ff0000" } }])));
    s.undo();
    expect(find(s, "a")).toMatchObject({ x: 0, fill: "#ff0000" });
  });

  it("does nothing to a shape someone else deleted", () => {
    const s = new BoardStore();
    s.change(() => [box("a")]);
    s.change((all) => all.map((e) => ({ ...e, x: 50 })));
    const doc = s.getSnapshot().doc;
    s.replace(reduce(doc, resolve(doc, [{ k: "del", p: "page-1", id: "a" }])));
    s.undo();
    expect(s.getSnapshot().elements).toEqual([]);
  });

  it("does not take a new page away from others who already use it", () => {
    const s = new BoardStore();
    s.addPage();
    const { doc, pageId } = s.getSnapshot();
    s.replace(reduce(doc, resolve(doc, [{ k: "add", p: pageId, e: box("theirs") }])));
    s.undo();
    expect(s.getSnapshot().doc.elements[pageId]).toHaveLength(1);
  });

  it("brings a deleted page back with everything on it", () => {
    const s = new BoardStore();
    s.addPage();
    s.change(() => [box("a"), box("b", { z: 2 })]);
    const page = s.getSnapshot().pageId;
    s.removePage(page);
    expect(s.getSnapshot().doc.elements[page]).toBeUndefined();
    s.undo();
    expect(s.getSnapshot().doc.elements[page].map((e) => e.id)).toEqual(["a", "b"]);
  });
});

describe("changes from others", () => {
  it("do not interrupt a drag", () => {
    const s = new BoardStore();
    s.change(() => [box("a"), box("b", { z: 2 })]);
    s.preview((all) => all.map((e) => (e.id === "a" ? { ...e, x: e.x + 40 } : e)));
    const doc = s.getSnapshot().doc;
    const base = reduce(doc, resolve(doc, [{ k: "set", p: "page-1", id: "a", f: { x: 0 } }]));
    s.replace(reduce(base, resolve(base, [
      { k: "set", p: "page-1", id: "a", f: { fill: "#00ff00" } },
      { k: "del", p: "page-1", id: "b" },
    ])));
    expect(find(s, "a")).toMatchObject({ x: 40, fill: "#00ff00" });
    const sent: Op[] = [];
    s.onOps((ops) => sent.push(...ops));
    s.commit();
    expect(toWire(sent)).toEqual([{ k: "set", p: "page-1", id: "a", f: { x: 40 } }]);
  });

  it("cannot remove the last page", () => {
    const s = new BoardStore();
    const doc = s.getSnapshot().doc;
    s.replace(reduce(doc, [{ kind: "page", id: "page-1", before: doc.pages[0] }]));
    expect(s.getSnapshot().doc.pages).toHaveLength(1);
  });
});

it("connectors follow the shapes they are attached to", () => {
  const s = new BoardStore();
  const line = refit(box("l", { type: "arrow", startBind: "a", endBind: "b", z: 3 }), [{ x: 0, y: 0 }, { x: 10, y: 10 }]);
  s.change(() => [box("a"), box("b", { x: 300, z: 2 }), line]);
  const before = find(s, "l")!;
  s.change((all) => all.map((e) => (e.id === "b" ? { ...e, y: 400 } : e)));
  expect(find(s, "l")!.h).toBeGreaterThan(before.h + 100);
  s.change((all) => all.filter((e) => e.id !== "b"));
  expect(find(s, "l")!.endBind).toBeUndefined();
});

describe("wire format", () => {
  it("sends only what changed, and null for what went away", () => {
    const before = box("a", { locked: true });
    const after = { ...before, x: 7, locked: undefined };
    expect(toWire([{ kind: "element", page: "p", id: "a", before, after }])).toEqual([
      { k: "set", p: "p", id: "a", f: { x: 7, locked: null } },
    ]);
  });

  it("mends an emoji that was cut in half", () => {
    const [op] = toWire([{ kind: "element", page: "p", id: "a", after: box("a", { text: "ok 😀 \ud83d" }) }]);
    expect(op.k === "add" && op.e.text).toBe("ok 😀 \ufffd");
  });

  it("skips edits to things that are gone", () => {
    const { doc } = new BoardStore().getSnapshot();
    expect(resolve(doc, [
      { k: "set", p: "page-1", id: "ghost", f: { x: 1 } },
      { k: "add", p: "nowhere", e: box("a") },
      { k: "page", page: { id: "nowhere", name: "x", order: 1 }, new: false },
      { k: "delpage", id: "page-1" },
    ])).toEqual([]);
  });
});
