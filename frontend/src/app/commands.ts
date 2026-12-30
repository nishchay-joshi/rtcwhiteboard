import type { App } from "./context";
import type { Element, Tool } from "../core/types";
import { align, distribute, duplicate, flip, reorder, tidy, type AlignMode, type ZMove } from "../core/arrange";
import { boundsOfElements, aabb } from "../core/geometry";
import { uid } from "../core/elements";
import * as io from "./io";
import { navigate } from "./route";
import { TEMPLATES } from "./templates";

export type Command = {
  id: string;
  label: string;
  group: string;
  /** "mod" is Ctrl on Windows/Linux and Cmd on macOS. The first one is shown in the UI. */
  keys?: string[];
  needsSelection?: boolean;
  run: (app: App) => void;
};

export const TOOLS: { id: Tool; label: string; key: string }[] = [
  { id: "select", label: "Select", key: "v" },
  { id: "hand", label: "Hand", key: "h" },
  { id: "draw", label: "Pen", key: "p" },
  { id: "magic", label: "Smart shapes", key: "w" },
  { id: "highlight", label: "Highlighter", key: "m" },
  { id: "eraser", label: "Eraser", key: "e" },
  { id: "rectangle", label: "Rectangle", key: "r" },
  { id: "ellipse", label: "Ellipse", key: "o" },
  { id: "diamond", label: "Diamond", key: "d" },
  { id: "triangle", label: "Triangle", key: "g" },
  { id: "star", label: "Star", key: "s" },
  { id: "hexagon", label: "Hexagon", key: "x" },
  { id: "line", label: "Line", key: "l" },
  { id: "arrow", label: "Arrow", key: "a" },
  { id: "text", label: "Text", key: "t" },
  { id: "sticky", label: "Sticky note", key: "n" },
  { id: "frame", label: "Frame", key: "f" },
  { id: "stamp", label: "Stamp", key: "j" },
  { id: "laser", label: "Laser pointer", key: "k" },
];

/** Apply `fn` to the selected, unlocked elements as one undo step. */
export function patchSelection(app: App, fn: (e: Element) => Element, tag?: string, includeLocked = false) {
  const ids = new Set(app.store.getSnapshot().selection);
  if (!ids.size) return;
  app.store.change((all) => all.map((e) => (ids.has(e.id) && (includeLocked || !e.locked) ? fn(e) : e)), tag);
}

const sel = (app: App) => app.store.getSnapshot().selection;

function remove(app: App) {
  const ids = new Set(sel(app));
  app.store.change((all) => {
    const next = all.filter((e) => !ids.has(e.id) || e.locked);
    return next.length === all.length ? all : next;
  });
}

function dup(app: App) {
  let ids: string[] = [];
  app.store.change((all) => {
    const copies = duplicate(all, sel(app));
    ids = copies.map((e) => e.id);
    return [...all, ...copies];
  });
  app.store.select(ids);
}

const arrange = (app: App, fn: (all: Element[], ids: string[]) => Element[]) =>
  app.store.change((all) => fn(all, sel(app)));

const zCommand = (move: ZMove, label: string, keys: string[]): Command => ({
  id: move, label, group: "Arrange", keys, needsSelection: true,
  run: (app) => arrange(app, (all, ids) => reorder(all, ids, move)),
});

const alignCommand = (mode: AlignMode): Command => ({
  id: `align-${mode}`, label: `Align ${mode}`, group: "Arrange", needsSelection: true,
  run: (app) => arrange(app, (all, ids) => align(all, ids, mode)),
});

export function startPresentation(app: App) {
  if (!app.store.getSnapshot().elements.some((e) => e.type === "frame")) {
    app.ui.toast("Draw a frame (F) first: each frame is a slide");
    return;
  }
  app.store.select([]);
  app.ui.set({ presenting: 0, tool: "laser", menu: null, palette: false });
  document.documentElement.requestFullscreen?.().catch(() => undefined);
}

export function slides(app: App) {
  return app.store
    .getSnapshot()
    .elements.filter((e) => e.type === "frame")
    .map((e) => ({ e, box: aabb(e) }))
    .sort((a, b) => (Math.abs(a.box.y - b.box.y) > 100 ? a.box.y - b.box.y : a.box.x - b.box.x));
}

export const COMMANDS: Command[] = [
  ...TOOLS.map<Command>((t) => ({ id: `tool-${t.id}`, label: t.label, group: "Tools", keys: [t.key], run: (a) => a.ui.set({ tool: t.id }) })),
  { id: "undo", label: "Undo", group: "Edit", keys: ["mod+z"], run: (a) => a.store.undo() },
  { id: "redo", label: "Redo", group: "Edit", keys: ["mod+shift+z", "mod+y"], run: (a) => a.store.redo() },
  { id: "select-all", label: "Select all", group: "Edit", keys: ["mod+a"], run: (a) => {
    a.store.select(a.store.getSnapshot().elements.filter((e) => !e.locked).map((e) => e.id));
    a.ui.set({ tool: "select" });
  } },
  { id: "duplicate", label: "Duplicate", group: "Edit", keys: ["mod+d"], needsSelection: true, run: dup },
  { id: "delete", label: "Delete", group: "Edit", keys: ["delete", "backspace"], needsSelection: true, run: remove },
  { id: "group", label: "Group", group: "Edit", keys: ["mod+g"], needsSelection: true, run: (a) => {
    const groupId = uid();
    if (sel(a).length > 1) patchSelection(a, (e) => ({ ...e, groupId }));
  } },
  { id: "ungroup", label: "Ungroup", group: "Edit", keys: ["mod+shift+g"], needsSelection: true, run: (a) => patchSelection(a, (e) => ({ ...e, groupId: undefined })) },
  { id: "lock", label: "Lock / unlock", group: "Edit", keys: ["mod+shift+l"], needsSelection: true, run: (a) => {
    const { elements, selection } = a.store.getSnapshot();
    const lock = elements.some((e) => selection.includes(e.id) && !e.locked);
    patchSelection(a, (e) => ({ ...e, locked: lock }), undefined, true);
  } },
  zCommand("forward", "Bring forward", ["]"]),
  zCommand("backward", "Send backward", ["["]),
  zCommand("front", "Bring to front", ["}"]),
  zCommand("back", "Send to back", ["{"]),
  ...(["left", "center", "right", "top", "middle", "bottom"] as const).map(alignCommand),
  { id: "distribute-x", label: "Distribute horizontally", group: "Arrange", needsSelection: true, run: (a) => arrange(a, (all, ids) => distribute(all, ids, "x")) },
  { id: "distribute-y", label: "Distribute vertically", group: "Arrange", needsSelection: true, run: (a) => arrange(a, (all, ids) => distribute(all, ids, "y")) },
  { id: "tidy", label: "Tidy into grid", group: "Arrange", needsSelection: true, run: (a) => arrange(a, tidy) },
  { id: "flip-x", label: "Flip horizontally", group: "Arrange", keys: ["shift+h"], needsSelection: true, run: (a) => arrange(a, (all, ids) => flip(all, ids, "x")) },
  { id: "flip-y", label: "Flip vertically", group: "Arrange", keys: ["shift+v"], needsSelection: true, run: (a) => arrange(a, (all, ids) => flip(all, ids, "y")) },

  { id: "zoom-in", label: "Zoom in", group: "View", keys: ["mod+=", "mod++", "="], run: (a) => a.controller.zoomBy(1.2) },
  { id: "zoom-out", label: "Zoom out", group: "View", keys: ["mod+-", "-"], run: (a) => a.controller.zoomBy(1 / 1.2) },
  { id: "zoom-100", label: "Zoom to 100%", group: "View", keys: ["shift+0", "mod+0"], run: (a) => a.controller.zoomAt(1) },
  { id: "zoom-fit", label: "Zoom to fit", group: "View", keys: ["shift+1"], run: (a) => a.controller.fitAll() },
  { id: "zoom-selection", label: "Zoom to selection", group: "View", keys: ["shift+2"], needsSelection: true, run: (a) => a.controller.fitSelection() },
  { id: "grid", label: "Cycle grid: dots, lines, off", group: "View", keys: ["mod+'"], run: (a) => {
    const g = a.ui.get().grid;
    a.ui.set({ grid: g === "dots" ? "lines" : g === "lines" ? "none" : "dots" });
  } },
  { id: "snap-grid", label: "Toggle snap to grid", group: "View", keys: ["mod+shift+'", "mod+\""], run: (a) => {
    a.ui.set({ snapGrid: !a.ui.get().snapGrid });
    a.ui.toast(`Snap to grid ${a.ui.get().snapGrid ? "on" : "off"}`);
  } },
  { id: "guides", label: "Toggle smart guides", group: "View", run: (a) => a.ui.set({ guides: !a.ui.get().guides }) },
  { id: "dark", label: "Toggle dark mode", group: "View", keys: ["alt+shift+d"], run: (a) => a.ui.set({ dark: !a.ui.get().dark }) },
  { id: "layers", label: "Toggle layers", group: "View", keys: ["alt+l"], run: (a) => a.ui.set({ layers: !a.ui.get().layers, activity: false }) },
  { id: "activity", label: "Toggle activity log", group: "View", keys: ["alt+a"], run: (a) => a.ui.set({ activity: !a.ui.get().activity, layers: false }) },
  { id: "boards", label: "All boards", group: "File", run: () => navigate("/") },
  { id: "minimap", label: "Toggle minimap", group: "View", keys: ["alt+m"], run: (a) => a.ui.set({ minimap: !a.ui.get().minimap }) },
  { id: "keep-tool", label: "Keep tool active after drawing", group: "View", keys: ["q"], run: (a) => {
    a.ui.set({ keepTool: !a.ui.get().keepTool });
    a.ui.toast(a.ui.get().keepTool ? "Tool stays selected" : "Back to select after drawing");
  } },
  { id: "present", label: "Present frames", group: "View", keys: ["mod+enter"], run: startPresentation },
  { id: "palette", label: "Command palette", group: "View", keys: ["mod+k", "/"], run: (a) => a.ui.set({ palette: true }) },
  { id: "help", label: "Keyboard shortcuts", group: "View", keys: ["?"], run: (a) => a.ui.set({ help: true }) },

  { id: "open", label: "Open file as new board…", group: "File", keys: ["mod+o"], run: (a) => io.pickFile(".json,application/json", ([f]) => f && void io.openFile(a, f)) },
  { id: "save", label: "Download board file", group: "File", keys: ["mod+s"], run: io.saveFile },
  { id: "image", label: "Insert image…", group: "File", keys: ["i"], run: (a) => io.pickFile("image/*", (f) => void io.insertImages(a, f)) },
  { id: "png", label: "Export PNG", group: "File", keys: ["mod+shift+e"], run: (a) => void io.exportPng(a) },
  { id: "svg", label: "Export SVG", group: "File", run: io.exportSvg },
  { id: "copy-png", label: "Copy as image", group: "File", keys: ["mod+shift+c"], run: (a) => void io.copyPng(a) },
  { id: "clear", label: "Clear page", group: "File", run: (a) => a.store.change((all) => (all.length ? [] : all)) },
  { id: "add-page", label: "New page", group: "File", run: (a) => a.store.addPage() },
  ...TEMPLATES.map<Command>((t) => ({
    id: `template-${t.id}`, label: `Template: ${t.name}`, group: "Templates",
    run: (a) => {
      const at = a.controller.center();
      io.insert(a, t.build(at), at);
      a.controller.fit(boundsOfElements(a.store.getSnapshot().elements.filter((e) => sel(a).includes(e.id))));
    },
  })),
];

export const command = (id: string) => COMMANDS.find((c) => c.id === id)!;
export const runCommand = (app: App, id: string) => command(id).run(app);

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

export const keyLabel = (key?: string) =>
  key
    ?.split("+")
    .map((k) => (k === "mod" ? (isMac ? "⌘" : "Ctrl") : k.length === 1 ? k.toUpperCase() : k[0].toUpperCase() + k.slice(1)))
    .join("+") ?? "";

export function chordOf(e: KeyboardEvent): string {
  // Alt turns letters into symbols on a Mac, so go by the physical key there
  const key = e.code.startsWith("Digit")
    ? e.code.slice(5)
    : e.altKey && e.code.startsWith("Key") ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
  // for punctuation the shifted character already says everything
  const shift = e.shiftKey && (/^[a-z0-9']$/.test(key) || key.length > 1);
  return `${e.ctrlKey || e.metaKey ? "mod+" : ""}${e.altKey ? "alt+" : ""}${shift ? "shift+" : ""}${key}`;
}
