export type Point = {
  x: number;
  y: number;
};

export type BaseObject = {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  locked: boolean;
  groupId?: string;
  opacity: number;
};

export type Stroke = BaseObject & {
  type: "stroke";
  points: Point[];
  color: string;
  lineWidth: number;
};

export type Shape = BaseObject & {
  type: "rectangle" | "ellipse" | "line" | "arrow" | "diamond" | "triangle";
  color: string;
  fill: string;
  lineWidth: number;
};

export type TextObject = BaseObject & {
  type: "text" | "sticky";
  text: string;
  color: string;
  fill: string;
  fontSize: number;
  fontFamily: string;
};

export type ImageObject = BaseObject & {
  type: "image";
  src: string;
  name: string;
};

export type WhiteboardObject = Stroke | Shape | TextObject | ImageObject;

export type Tool =
  | "select"
  | "hand"
  | "pen"
  | "eraser"
  | "rectangle"
  | "ellipse"
  | "line"
  | "arrow"
  | "diamond"
  | "triangle"
  | "text"
  | "sticky";

export type Handle = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "rotate";

export type Viewport = {
  x: number;
  y: number;
  zoom: number;
};

export type BoardState = {
  objects: WhiteboardObject[];
  selectedIds: string[];
  tool: Tool;
  viewport: Viewport;
  grid: boolean;
  snap: boolean;
  color: string;
  fill: string;
  lineWidth: number;
  fontSize: number;
};

export const createId = (): string => crypto.randomUUID();
