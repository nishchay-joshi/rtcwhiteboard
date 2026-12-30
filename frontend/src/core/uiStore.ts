import { DEFAULT_STYLE } from "./elements";
import type { Camera, GridStyle, Style, Tool } from "./types";

export type UI = {
  tool: Tool;
  keepTool: boolean;
  camera: Camera;
  style: Style;
  stickyColor: string;
  stamp: string;
  grid: GridStyle;
  snapGrid: boolean;
  guides: boolean;
  dark: boolean;
  minimap: boolean;
  layers: boolean;
  activity: boolean;
  palette: boolean;
  help: boolean;
  editing: { id: string; isNew: boolean } | null;
  menu: { x: number; y: number } | null;
  presenting: number | null;
  toast: string;
};

const PREFS = ["grid", "snapGrid", "guides", "dark", "minimap", "style", "stickyColor", "stamp"] as const;
const KEY = "whiteboard-prefs";

function initial(): UI {
  const base: UI = {
    tool: "select",
    keepTool: false,
    camera: { x: 0, y: 0, zoom: 1 },
    style: DEFAULT_STYLE,
    stickyColor: "#ffe58a",
    stamp: "👍",
    grid: "dots",
    snapGrid: false,
    guides: true,
    dark: window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false,
    minimap: window.innerWidth > 900,
    layers: false,
    activity: false,
    palette: false,
    help: false,
    editing: null,
    menu: null,
    presenting: null,
    toast: "",
  };
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<UI>;
    return { ...base, ...saved, style: { ...base.style, ...saved.style } };
  } catch {
    return base;
  }
}

export class UIStore {
  private state = initial();
  private listeners = new Set<() => void>();
  private toastTimer: number | undefined;

  get = () => this.state;

  set = (patch: Partial<UI>) => {
    this.state = { ...this.state, ...patch };
    if (PREFS.some((k) => k in patch)) {
      try {
        localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(PREFS.map((k) => [k, this.state[k]]))));
      } catch { /* private mode: preferences just don't stick */ }
    }
    this.listeners.forEach((l) => l());
  };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  toast = (message: string) => {
    window.clearTimeout(this.toastTimer);
    this.set({ toast: message });
    this.toastTimer = window.setTimeout(() => this.set({ toast: "" }), 2200);
  };
}
