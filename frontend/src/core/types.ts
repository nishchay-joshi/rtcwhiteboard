export type Point = { x: number; y: number };
export type Bounds = { x: number; y: number; w: number; h: number };

export type ShapeKind = "rectangle" | "ellipse" | "diamond" | "triangle" | "star" | "hexagon";
export type ElementType =
  | ShapeKind
  | "line"
  | "arrow"
  | "draw"
  | "highlight"
  | "text"
  | "sticky"
  | "frame"
  | "image"
  | "stamp";

export type Dash = "solid" | "dashed" | "dotted";
export type FontKey = "sans" | "hand" | "serif" | "mono";
export type Align = "left" | "center" | "right";
export type ArrowHead = "none" | "arrow" | "triangle" | "dot";

/** "ink" adapts to the theme, "none" means no paint. Anything else is a CSS colour. */
export type Color = string;

/**
 * One flat, JSON-safe record per object. Every change is a whole-element swap,
 * which is what makes the op log (and a future websocket sync) trivial.
 */
export type Element = {
  id: string;
  type: ElementType;
  x: number;
  y: number;
  w: number;
  h: number;
  /** radians, around the element centre */
  rot: number;
  /** stacking order */
  z: number;
  stroke: Color;
  fill: Color;
  strokeWidth: number;
  dash: Dash;
  opacity: number;
  sketch: boolean;
  round: boolean;
  seed: number;
  text: string;
  fontSize: number;
  font: FontKey;
  align: Align;
  /** local coordinates relative to (x, y): draw, highlight, line, arrow */
  points?: Point[];
  /** line/arrow bend: offset of the curve midpoint from the straight midpoint */
  bend?: Point;
  startHead?: ArrowHead;
  endHead?: ArrowHead;
  startBind?: string;
  endBind?: string;
  /** text only: width follows content until the user resizes it */
  autoWidth?: boolean;
  groupId?: string;
  locked?: boolean;
  src?: string;
  name?: string;
};

export type Page = { id: string; name: string; order: number };

export type Doc = {
  name: string;
  pages: Page[];
  /** pageId -> elements sorted by z */
  elements: Record<string, Element[]>;
};

export type Tool =
  | "select"
  | "hand"
  | "draw"
  | "highlight"
  | "eraser"
  | "laser"
  | "magic"
  | ShapeKind
  | "line"
  | "arrow"
  | "text"
  | "sticky"
  | "frame"
  | "stamp";

export type Camera = { x: number; y: number; zoom: number };

export type Style = Pick<
  Element,
  "stroke" | "fill" | "strokeWidth" | "dash" | "opacity" | "sketch" | "round" | "fontSize" | "font" | "align"
> & { startHead: ArrowHead; endHead: ArrowHead };

export type GridStyle = "dots" | "lines" | "none";
