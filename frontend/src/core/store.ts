import type { Doc, Element, Page } from "./types";
import { applyBindings } from "./bindings";
import { uid } from "./elements";

/** The unit of change. Send these over a websocket and you have collaboration. */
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
  // fixed id so two fresh tabs agree on what "page one" is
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

function reduce(doc: Doc, ops: Op[]): Doc {
  let { name, pages } = doc;
  const elements = { ...doc.elements };
  const touched = new Map<string, Map<string, Element>>();
  for (const op of ops) {
    if (op.kind === "name") name = op.after;
    else if (op.kind === "page") {
      pages = pages.filter((p) => p.id !== op.id);
      if (op.after) {
        pages = [...pages, op.after].sort((a, b) => a.order - b.order);
        elements[op.id] ??= [];
      }
    } else {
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
  private pending: { page: string; before: Element[] } | null = null;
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
    this.pending ??= { page: this.pageId, before: this.snapshot.elements };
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
    const ops = undo ? [...entry.ops].reverse().map(invert) : entry.ops;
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

  /** Changes that came from somewhere else: applied, never put on the local undo stack. */
  applyRemote(ops: Op[]) {
    if (this.pending) {
      // keep the in-flight gesture's baseline current so it doesn't claim remote edits
      const { page, before } = this.pending;
      const base = reduce({ ...this.doc, elements: { ...this.doc.elements, [page]: before } }, ops);
      this.pending.before = base.elements[page] ?? before;
    }
    this.doc = reduce(this.doc, ops);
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

  /** Replace everything (file open / restore). Clears history. */
  load(doc: Doc, { silent = false } = {}) {
    this.pending = null;
    const previous = this.doc;
    this.doc = doc;
    this.pageId = doc.pages[0].id;
    this.selection = [];
    this.past = [];
    this.future = [];
    this.emit();
    if (silent) return;
    const ops: Op[] = [{ kind: "name", before: previous.name, after: doc.name }];
    for (const p of previous.pages) if (!doc.pages.some((n) => n.id === p.id)) ops.push({ kind: "page", id: p.id, before: p });
    for (const p of doc.pages) {
      ops.push({ kind: "page", id: p.id, after: p });
      ops.push(...diff(p.id, previous.elements[p.id] ?? [], doc.elements[p.id] ?? []));
    }
    this.broadcast(ops);
  }
}
