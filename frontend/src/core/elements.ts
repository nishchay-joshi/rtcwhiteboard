import type { Element, ElementType, Style } from "./types";

export const uid = (): string =>
  typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

export const DEFAULT_STYLE: Style = {
  stroke: "ink",
  fill: "none",
  strokeWidth: 2,
  dash: "solid",
  opacity: 1,
  sketch: false,
  round: true,
  fontSize: 20,
  font: "sans",
  align: "center",
  startHead: "none",
  endHead: "arrow",
};

export const STICKY_COLORS = ["#ffe58a", "#ffc9c9", "#b2f2bb", "#a5d8ff", "#d0bfff", "#ffd8a8"];

export const SHAPES: ElementType[] = ["rectangle", "ellipse", "diamond", "triangle", "star", "hexagon"];
export const isShape = (t: ElementType) => SHAPES.includes(t);
export const isLinear = (e: Element) => e.type === "line" || e.type === "arrow";
export const isFreehand = (e: Element) => e.type === "draw" || e.type === "highlight";
export const hasLabel = (e: Element) =>
  isShape(e.type) || isLinear(e) || e.type === "text" || e.type === "sticky" || e.type === "frame";

export function makeElement(type: ElementType, style: Style, patch: Partial<Element> = {}): Element {
  const linear = type === "line" || type === "arrow";
  return {
    id: uid(),
    type,
    x: 0,
    y: 0,
    w: 0,
    h: 0,
    rot: 0,
    z: 0,
    stroke: style.stroke,
    fill: style.fill,
    strokeWidth: style.strokeWidth,
    dash: style.dash,
    opacity: style.opacity,
    sketch: style.sketch,
    round: style.round,
    seed: Math.floor(Math.random() * 2 ** 31),
    text: "",
    fontSize: style.fontSize,
    font: style.font,
    align: type === "text" ? "left" : style.align,
    ...(linear ? { startHead: style.startHead, endHead: type === "arrow" ? style.endHead : "none" } : {}),
    ...patch,
  } as Element;
}
