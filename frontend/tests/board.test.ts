import { describe, expect, it } from "vitest";
import { describe as tell, type Activity } from "../src/core/activity";
import { align, cloneElements, distribute, reorder, withGroups } from "../src/core/arrange";
import { aabb, hitElement, topHit } from "../src/core/geometry";
import { parseRoute } from "../src/app/route";
import { isElement, parseDoc, renderSvg, serializeDoc } from "../src/services/exporters";
import { THEMES } from "../src/canvas/render";
import { emptyDoc } from "../src/core/store";
import { box } from "./helpers";

describe("arranging", () => {
  const three = [box("a"), box("b", { x: 130, y: 40, z: 2 }), box("c", { x: 500, y: 90, z: 3 })];
  const ids = ["a", "b", "c"];

  it("aligns and distributes", () => {
    expect(align(three, ids, "top").map((e) => e.y)).toEqual([0, 0, 0]);
    expect(distribute(three, ids, "x").map((e) => e.x)).toEqual([0, 250, 500]);
  });

  it("leaves locked things where they are", () => {
    const locked = three.map((e) => (e.id === "c" ? { ...e, locked: true } : e));
    expect(align(locked, ids, "left")[2].x).toBe(500);
  });

  it("reorders", () => {
    const order = (move: Parameters<typeof reorder>[2]) => reorder(three, ["b"], move).sort((x, y) => x.z - y.z).map((e) => e.id).join("");
    expect([order("front"), order("back"), order("forward"), order("backward")]).toEqual(["acb", "bac", "acb", "bac"]);
  });

  it("copies keep groups and connectors among themselves", () => {
    const source = [box("a", { groupId: "g" }), box("l", { type: "arrow", startBind: "a", endBind: "elsewhere", groupId: "g" })];
    const [a, l] = cloneElements(source, 10, 0, 5);
    expect(l.startBind).toBe(a.id);
    expect(l.endBind).toBeUndefined();
    expect(a.groupId).toBe(l.groupId);
    expect(a.groupId).not.toBe("g");
    expect(withGroups([a, l], [a.id])).toHaveLength(2);
  });
});

describe("clicking", () => {
  it("goes through a hollow shape to what is under it", () => {
    const under = box("under", { x: 20, y: 20, w: 30, h: 30, fill: "#fff" });
    expect(topHit([under, box("over")], { x: 30, y: 30 }, 4)?.id).toBe("under");
    expect(topHit([box("over")], { x: 50, y: 40 }, 4)?.id).toBe("over");
  });

  it("respects rotation", () => {
    const e = box("a", { w: 200, h: 20, rot: Math.PI / 2, fill: "#fff" });
    expect(hitElement(e, { x: 100, y: 90 }, 2)).toBe("exact");
    expect(hitElement(e, { x: 190, y: 10 }, 2)).toBeNull();
    expect(aabb(e).h).toBeCloseTo(200);
  });
});

describe("files", () => {
  it("round-trips, minus anything unsafe", () => {
    const doc = { ...emptyDoc(), elements: { "page-1": [box("a"), box("evil", { type: "image", src: "https://evil.example/x.png" })] } };
    expect(parseDoc(serializeDoc(doc)).elements["page-1"].map((e) => e.id)).toEqual(["a"]);
    expect(() => parseDoc('{"nope":1}')).toThrow();
    expect(isElement({ ...box("a"), x: "1" })).toBe(false);
  });

  it("escapes SVG", () => {
    const svg = renderSvg([box("a", { stroke: '"/><script>alert(1)</script>' })], THEMES.light);
    expect(svg).not.toContain("<script>");
  });
});

it("parses routes", () => {
  expect(parseRoute("/")).toEqual({ name: "boards" });
  expect(parseRoute("/b/x%2Fy")).toEqual({ name: "board", id: "x/y" });
  expect(parseRoute("/join/tok")).toEqual({ name: "join", token: "tok" });
  expect(parseRoute("/join/%E0%A4%A")).toEqual({ name: "boards" });
});

it("writes the activity log in plain words", () => {
  const entry = (patch: Partial<Activity>): Activity => ({ seq: 1, user: "u", name: "Ann", at: 0, verb: "moved", page: "p", types: [], ids: [], count: 0, detail: "", ...patch });
  expect(tell(entry({ types: ["sticky"], count: 3 }))).toBe("moved 3 sticky notes");
  expect(tell(entry({ types: ["sticky", "text"], count: 4 }))).toBe("moved 4 items");
  expect(tell(entry({ verb: "deleted", types: ["rectangle"], count: 1, detail: "Plan" }))).toBe("deleted a rectangle “Plan”");
  expect(tell(entry({ verb: "wrote", types: ["text"], count: 1, detail: "Hi" }))).toBe("wrote “Hi”");
});
