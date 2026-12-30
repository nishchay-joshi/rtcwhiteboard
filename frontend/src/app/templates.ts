import type { Element, ElementType, Point, Style } from "../core/types";
import { DEFAULT_STYLE, makeElement, STICKY_COLORS } from "../core/elements";
import { refit } from "../core/geometry";

type Build = (at: Point) => Element[];

const style: Style = { ...DEFAULT_STYLE };

const box = (type: ElementType, x: number, y: number, w: number, h: number, patch: Partial<Element> = {}) =>
  makeElement(type, style, { x, y, w, h, ...patch });

const frame = (x: number, y: number, w: number, h: number, name: string) =>
  box("frame", x, y, w, h, { text: name, name });

const sticky = (x: number, y: number, color: number, text: string) =>
  box("sticky", x, y, 160, 130, { fill: STICKY_COLORS[color], text, fontSize: 18 });

const arrow = (from: Element, to: Element) => {
  const start = { x: from.x + from.w / 2, y: from.y + from.h / 2 };
  const el = makeElement("arrow", style, { x: start.x, y: start.y, startBind: from.id, endBind: to.id });
  return refit(el, [{ x: 0, y: 0 }, { x: to.x + to.w / 2 - start.x, y: to.y + to.h / 2 - start.y }]);
};

const columns = (titles: string[], colors: number[], notes: string[]): Build => (at) => {
  const width = 360;
  const left = at.x - (titles.length * (width + 24)) / 2;
  return titles.flatMap((title, i) => {
    const x = left + i * (width + 24);
    return [
      frame(x, at.y - 260, width, 520, title),
      sticky(x + 16, at.y - 240, colors[i], notes[i]),
    ];
  });
};

export const TEMPLATES: { id: string; name: string; build: Build }[] = [
  { id: "kanban", name: "Kanban board", build: columns(["To do", "Doing", "Done"], [3, 0, 2], ["First task", "In progress", "Shipped 🎉"]) },
  { id: "retro", name: "Retrospective", build: columns(["Went well", "To improve", "Action items"], [2, 1, 4], ["Something great", "Something rough", "We will…"]) },
  {
    id: "swot", name: "SWOT analysis",
    build: (at) =>
      ["Strengths", "Weaknesses", "Opportunities", "Threats"].map((name, i) =>
        box("rectangle", at.x - 330 + (i % 2) * 340, at.y - 250 + Math.floor(i / 2) * 260, 320, 240, {
          fill: STICKY_COLORS[[2, 1, 3, 5][i]], text: name, fontSize: 24,
        })),
  },
  {
    id: "flow", name: "Flowchart",
    build: (at) => {
      const start = box("ellipse", at.x - 80, at.y - 260, 160, 70, { text: "Start", fill: "#b2f2bb" });
      const step = box("rectangle", at.x - 90, at.y - 130, 180, 80, { text: "Do the thing" });
      const check = box("diamond", at.x - 90, at.y + 10, 180, 130, { text: "Worked?", fill: "#ffe58a" });
      const done = box("ellipse", at.x - 80, at.y + 210, 160, 70, { text: "Done", fill: "#a5d8ff" });
      const fix = box("rectangle", at.x + 190, at.y + 35, 160, 80, { text: "Fix it" });
      return [start, step, check, done, fix, arrow(start, step), arrow(step, check), arrow(check, done), arrow(check, fix), arrow(fix, step)];
    },
  },
  {
    id: "mindmap", name: "Mind map",
    build: (at) => {
      const root = box("ellipse", at.x - 100, at.y - 50, 200, 100, { text: "Big idea", fill: "#d0bfff", fontSize: 24 });
      const leaves = [[-360, -180], [240, -180], [-360, 120], [240, 120]].map(([dx, dy], i) =>
        box("rectangle", at.x + dx, at.y + dy, 140, 64, { text: `Branch ${i + 1}`, fill: STICKY_COLORS[i] }));
      return [root, ...leaves, ...leaves.map((leaf) => ({ ...arrow(root, leaf), endHead: "none" as const }))];
    },
  },
  {
    id: "wireframe", name: "App wireframe",
    build: (at) => {
      const x = at.x - 180;
      const y = at.y - 320;
      return [
        frame(x, y, 360, 640, "Phone screen"),
        box("rectangle", x + 20, y + 24, 320, 48, { text: "Header" }),
        box("rectangle", x + 20, y + 92, 320, 180, { text: "Hero image", dash: "dashed" }),
        box("rectangle", x + 20, y + 292, 150, 120, { text: "Card" }),
        box("rectangle", x + 190, y + 292, 150, 120, { text: "Card" }),
        box("rectangle", x + 20, y + 540, 320, 56, { text: "Primary button", fill: "#a5d8ff" }),
      ];
    },
  },
];
