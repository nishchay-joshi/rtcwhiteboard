import type { App } from "./context";
import type { Element, Point } from "../core/types";
import { makeElement } from "../core/elements";
import { boundsOfElements, centerOf } from "../core/geometry";
import { cloneElements, withGroups } from "../core/arrange";
import { nextZ } from "../core/store";
import { download, isElement, parseDoc, renderPng, renderSvg, serializeDoc } from "../services/exporters";
import { THEMES } from "../canvas/render";
import { fitText } from "../canvas/text";
import { api, ApiError } from "../services/api";
import { navigate } from "./route";

const MARK = "whiteboard/elements:";
let internal = "";
/** Everyone on the board downloads these. */
const MAX_IMAGE = 4_000_000;

const fileName = (app: App, ext: string) =>
  `${app.store.getSnapshot().doc.name.replace(/[^\p{L}\p{N}-]+/gu, "-") || "whiteboard"}.${ext}`;

const theme = (app: App) => THEMES[app.ui.get().dark ? "dark" : "light"];

/** The selection if there is one, otherwise the whole page. */
function exportable(app: App): Element[] {
  const { elements, selection } = app.store.getSnapshot();
  return selection.length ? elements.filter((e) => selection.includes(e.id)) : elements;
}

export const saveFile = (app: App) =>
  download(fileName(app, "board.json"), serializeDoc(app.store.getSnapshot().doc), "application/json");

/** A file becomes a new board of its own, so it can never wipe out one that others are using. */
export async function importBoard(file: File) {
  const doc = parseDoc(await file.text());
  navigate(`/b/${(await api.createBoard(doc.name, doc)).id}`);
}

export async function openFile(app: App, file: File) {
  try {
    await importBoard(file);
  } catch (e) {
    app.ui.toast(e instanceof ApiError ? e.message : "That is not a valid board file");
  }
}

export async function exportPng(app: App) {
  try {
    download(fileName(app, "png"), await renderPng(exportable(app), theme(app)));
  } catch {
    app.ui.toast("PNG export failed");
  }
}

export const exportSvg = (app: App) =>
  download(fileName(app, "svg"), renderSvg(exportable(app), theme(app)), "image/svg+xml");

export async function copyPng(app: App) {
  try {
    // pass the promise so Safari keeps the user-gesture permission
    await navigator.clipboard.write([new ClipboardItem({ "image/png": renderPng(exportable(app), theme(app)) })]);
    app.ui.toast("Image copied");
  } catch {
    app.ui.toast("Your browser blocked image copy");
  }
}

export function copySelection(app: App): string | null {
  const { elements, selection } = app.store.getSnapshot();
  const picked = elements.filter((e) => selection.includes(e.id));
  if (!picked.length) return null;
  internal = MARK + JSON.stringify(picked);
  return internal;
}

export function copyViaMenu(app: App) {
  const data = copySelection(app);
  if (data) navigator.clipboard?.writeText(data).catch(() => undefined);
}

export async function pasteViaMenu(app: App, at?: Point) {
  const text = await navigator.clipboard?.readText().catch(() => "");
  pasteText(app, text || internal, at);
}

export function pasteText(app: App, text: string, at?: Point) {
  if (!text) return;
  const target = at ?? app.controller.center();
  if (!text.startsWith(MARK)) {
    const { style } = app.ui.get();
    const el = fitText(makeElement("text", style, { text: text.slice(0, 5000), autoWidth: true }));
    app.controller.create({ ...el, x: target.x - el.w / 2, y: target.y - el.h / 2 });
    return;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(MARK.length));
  } catch {
    return;
  }
  const items = Array.isArray(parsed) ? parsed.filter(isElement) : [];
  if (items.length) insert(app, items, target);
}

/** Drop a set of elements so that their shared centre lands on `at`. */
export function insert(app: App, items: Element[], at: Point) {
  const c = centerOf(boundsOfElements(items)!);
  let ids: string[] = [];
  app.store.change((all) => {
    const copies = cloneElements(items, at.x - c.x, at.y - c.y, nextZ(all));
    ids = copies.map((e) => e.id);
    return [...all, ...copies];
  });
  app.store.select(withGroups(app.store.getSnapshot().elements, ids));
  app.ui.set({ tool: "select" });
}

const readAsDataUrl = (file: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });

export async function insertImages(app: App, files: File[], at?: Point) {
  let cursor = at ?? app.controller.center();
  for (const file of files.filter((f) => f.type.startsWith("image/"))) {
    try {
      let src = await readAsDataUrl(file);
      const img = await loadImage(src);
      let { naturalWidth: w, naturalHeight: h } = img;
      w ||= 300;
      h ||= 200;
      // keep autosave and exports light
      const shrink = Math.min(1, 2000 / Math.max(w, h));
      if (shrink < 1 || src.length > MAX_IMAGE) {
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(w * shrink);
        canvas.height = Math.round(h * shrink);
        canvas.getContext("2d")!.drawImage(img, 0, 0, canvas.width, canvas.height);
        src = canvas.toDataURL(file.type === "image/jpeg" ? "image/jpeg" : "image/png", 0.9);
        if (src.length > MAX_IMAGE) src = canvas.toDataURL("image/jpeg", 0.85);
      }
      const fit = Math.min(1, 480 / w, 360 / h);
      const el = makeElement("image", app.ui.get().style, {
        x: cursor.x - (w * fit) / 2, y: cursor.y - (h * fit) / 2, w: w * fit, h: h * fit,
        src, name: file.name, opacity: 1,
      });
      app.controller.create(el);
      cursor = { x: cursor.x + 32, y: cursor.y + 32 };
    } catch {
      app.ui.toast(`Could not read ${file.name}`);
    }
  }
}

export function pickFile(accept: string, onPick: (files: File[]) => void) {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = accept;
  input.multiple = accept.startsWith("image");
  // in the page, because a loose element can be garbage collected before the user has picked
  input.hidden = true;
  document.body.append(input);
  input.onchange = () => {
    input.remove();
    onPick([...(input.files ?? [])]);
  };
  input.oncancel = () => input.remove();
  input.click();
}
