import type { Doc, Element, Page } from "./types";
import { applyBindings } from "./bindings";
import { uid } from "./elements";
import { resolve, toWire } from "./wire";

/** The unit of change, with both sides of it so that it can be undone. wire.ts turns these into messages. */
export type Op =
  | { kind: "element"; page: string; id: string; before?: Element; after?: Element }
  | { kind: "page"; id: string; before?: Page; after?: Page }
  | { kind: "name"; before: string; after: string };

export type BoardSnapshot = {
  doc: Doc;
  pageId: string;
  elements: Element[];
  selection: string[];
  canUndo: boolean;
  canRedo: boolean;
};

type Entry = { ops: Op[]; tag?: string; time: number };

export function emptyDoc(): Doc {
  // the id every new board starts with on the server too
  const id = "page-1";
  return { name: "Untitled board", pages: [{ id, name: "Page 1", order: 0 }], elements: { [id]: [] } };
}

const byZ = (a: Element, b: Element) => a.z - b.z || (a.id < b.id ? -1 : 1);

export const nextZ = (elements: Element[]) => (elements.length ? elements[elements.length - 1].z + 1 : 1);

function diff(page: string, before: Element[], after: Element[]): Op[] {
  if (before === after) return [];
  const old = new Map(before.map((e) => [e.id, e]));
  const ops: Op[] = [];
  for (const e of after) {
    const prev = old.get(e.id);
    if (prev !== e) ops.push({ kind: "element", page, id: e.id, before: prev, after: e });
    old.delete(e.id);
  }
  for (const prev of old.values()) ops.push({ kind: "element", page, id: prev.id, before: prev });
  return ops;
}

const invert = (op: Op) => ({ ...op, before: op.after, after: op.before }) as Op;

export function reduce(doc: Doc, ops: Op[]): Doc {
  let { name, pages } = doc;
  const elements = { ...doc.elements };
  const touched = new Map<string, Map<string, Element>>();
  for (const op of ops) {
    if (op.kind === "name") name = op.after;
    else if (op.kind === "page") {
      const others = pages.filter((p) => p.id !== op.id);
      if (op.after) {
        pages = [...others, op.after].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
        elements[op.id] ??= [];
      } else if (others.length) {
        pages = others;
        delete elements[op.id];
        touched.delete(op.id);
      }
    } else if (elements[op.page]) {
      let map = touched.get(op.page);
      if (!map) touched.set(op.page, (map = new Map((elements[op.page] ?? []).map((e) => [e.id, e]))));
      if (op.after) map.set(op.id, op.after);
      else map.delete(op.id);
    }
  }
  for (const [page, map] of touched) elements[page] = [...map.values()].sort(byZ);
  return { name, pages, elements };
}

export class BoardStore {
  private doc: Doc;
  private pageId: string;
  private selection: string[] = [];
  private past: Entry[] = [];
  private future: Entry[] = [];
  private pending: { page: string; before: Element[]; fn: (original: Element[]) => Element[] } | null = null;
  private listeners = new Set<() => void>();
  private opListeners = new Set<(ops: Op[]) => void>();
  private snapshot: BoardSnapshot;

  constructor(doc: Doc = emptyDoc()) {
    this.doc = doc;
    this.pageId = doc.pages[0].id;
    this.snapshot = this.build();
  }

  private build(): BoardSnapshot {
    const elements = this.doc.elements[this.pageId] ?? [];
    const ids = new Set(elements.map((e) => e.id));
    this.selection = this.selection.filter((id) => ids.has(id));
    return {
      doc: this.doc,
      pageId: this.pageId,
      elements,
      selection: this.selection,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
    };
  }

  private emit() {
    this.snapshot = this.build();
    this.listeners.forEach((l) => l());
  }

  private broadcast(ops: Op[]) {
    if (ops.length) this.opListeners.forEach((l) => l(ops));
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  onOps = (listener: (ops: Op[]) => void) => {
    this.opListeners.add(listener);
    return () => void this.opListeners.delete(listener);
  };

  getSnapshot = () => this.snapshot;

  private record(ops: Op[], tag?: string) {
    if (!ops.length) return;
    const last = this.past[this.past.length - 1];
    const now = Date.now();
    // merge rapid edits with the same tag (sliders, colour pickers, nudges)
    if (tag && last?.tag === tag && now - last.time < 600) {
      last.ops = [...last.ops, ...ops];
      last.time = now;
    } else {
      this.past.push({ ops, tag, time: now });
      if (this.past.length > 300) this.past.shift();
    }
    this.future = [];
  }

  /** One undoable change to the current page. */
  change(fn: (elements: Element[]) => Element[], tag?: string) {
    this.commit();
    const before = this.snapshot.elements;
    const raw = fn(before);
    if (raw === before) return;
    const ops = diff(this.pageId, before, applyBindings([...raw].sort(byZ)));
    if (!ops.length) return;
    this.doc = reduce(this.doc, ops);
    this.record(ops, tag);
    this.emit();
    this.broadcast(ops);
  }

  /** Live preview during a drag; `commit` turns the whole gesture into one undo step. */
  preview(fn: (original: Element[]) => Element[]) {
    this.pending ??= { page: this.pageId, before: this.snapshot.elements, fn };
    this.pending.fn = fn;
    const next = applyBindings(fn(this.pending.before));
    this.doc = { ...this.doc, elements: { ...this.doc.elements, [this.pending.page]: next } };
    this.emit();
  }

  commit() {
    if (!this.pending) return;
    const { page, before } = this.pending;
    this.pending = null;
    const ops = diff(page, before, this.doc.elements[page] ?? []);
    if (!ops.length) return;
    this.doc = reduce(this.doc, ops);
    this.record(ops);
    this.emit();
    this.broadcast(ops);
  }

  /** Elements as they look in the current gesture, to show to others. */
  previewed(): Element[] {
    if (!this.pending) return [];
    const before = new Set(this.pending.before);
    return (this.doc.elements[this.pending.page] ?? []).filter((e) => !before.has(e));
  }

  cancel() {
    if (!this.pending) return;
    const { page, before } = this.pending;
    this.pending = null;
    this.doc = { ...this.doc, elements: { ...this.doc.elements, [page]: before } };
    this.emit();
  }

  private travel(from: Entry[], to: Entry[], undo: boolean) {
    this.commit();
    const entry = from.pop();
    if (!entry) return;
    // re-read against the board as it is now, so that only your own changes are
    // taken back and whatever others did to the same things since then stays
    const wires = toWire(undo ? [...entry.ops].reverse().map(invert) : entry.ops);
    const going = new Set(wires.map((w) => (w.k === "del" ? w.id : "")));
    const kept = wires.filter(
      // a page you added isn't yours to take away once others have drawn on it
      (w) => w.k !== "delpage" || (this.doc.elements[w.id] ?? []).every((e) => going.has(e.id)),
    );
    const ops = resolve(this.doc, kept);
    this.doc = reduce(this.doc, ops);
    to.push(entry);
    const touched = ops.find((o) => o.kind === "element");
    if (touched?.kind === "element" && this.doc.elements[touched.page]) this.pageId = touched.page;
    this.ensurePage();
    this.emit();
    this.broadcast(ops);
  }

  undo = () => this.travel(this.past, this.future, true);
  redo = () => this.travel(this.future, this.past, false);

  /** Swap in a newer document from the server. Undo history and a gesture in progress carry on. */
  replace(doc: Doc) {
    this.doc = doc;
    if (this.pending) {
      const { page, fn } = this.pending;
      if (doc.elements[page]) {
        this.pending.before = doc.elements[page];
        this.doc = { ...doc, elements: { ...doc.elements, [page]: applyBindings(fn(doc.elements[page])) } };
      } else this.pending = null;
    }
    this.ensurePage();
    this.emit();
  }

  select = (ids: string[]) => {
    if (ids.length === this.selection.length && ids.every((id, i) => id === this.selection[i])) return;
    this.selection = ids;
    this.emit();
  };

  private ensurePage() {
    if (!this.doc.pages.some((p) => p.id === this.pageId)) this.pageId = this.doc.pages[0].id;
  }

  setPage = (id: string) => {
    this.commit();
    if (!this.doc.pages.some((p) => p.id === id)) return;
    this.pageId = id;
    this.selection = [];
    this.emit();
  };

  private docChange(ops: Op[], tag?: string) {
    this.commit();
    this.doc = reduce(this.doc, ops);
    this.record(ops, tag);
    this.ensurePage();
    this.emit();
    this.broadcast(ops);
  }

  rename = (name: string) => this.docChange([{ kind: "name", before: this.doc.name, after: name }], "board-name");

  addPage = () => {
    const order = Math.max(...this.doc.pages.map((p) => p.order)) + 1;
    const page = { id: uid(), name: `Page ${this.doc.pages.length + 1}`, order };
    this.docChange([{ kind: "page", id: page.id, after: page }]);
    this.setPage(page.id);
  };

  renamePage = (id: string, name: string) => {
    const before = this.doc.pages.find((p) => p.id === id);
    if (before) this.docChange([{ kind: "page", id, before, after: { ...before, name } }]);
  };

  removePage = (id: string) => {
    const before = this.doc.pages.find((p) => p.id === id);
    if (!before || this.doc.pages.length < 2) return;
    const elements = (this.doc.elements[id] ?? []).map<Op>((e) => ({ kind: "element", page: id, id: e.id, before: e }));
    // page op goes last so that undo (which replays in reverse) recreates the page first
    this.docChange([...elements, { kind: "page", id, before }]);
  };
}
