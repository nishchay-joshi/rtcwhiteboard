import type { Doc, Element, Page } from "./types";
import type { Op } from "./store";

/**
 * What travels to the server. Edits carry only the fields that changed, so two
 * people can recolour and move the same shape at once without a fight.
 * The server's side of this is backend/app/document.py.
 */
export type Wire =
  | { k: "add"; p: string; e: Element }
  | { k: "set"; p: string; id: string; f: Record<string, unknown> }
  | { k: "del"; p: string; id: string }
  | { k: "page"; page: Page; new: boolean }
  | { k: "delpage"; id: string }
  | { k: "name"; name: string };

const same = (a: unknown, b: unknown) =>
  a === b || (typeof a === "object" && typeof b === "object" && JSON.stringify(a) === JSON.stringify(b));

/** Half an emoji, from cutting text in the wrong place, is not valid text to a server. */
const whole = <T>(value: T): T =>
  typeof value === "string" ? (value.replace(/\p{Surrogate}/gu, "\ufffd") as T) : value;

/** Changed fields, with null for the ones that went away. */
function changedFields(before: Element, after: Element) {
  const fields: Record<string, unknown> = {};
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof Element>) {
    if (!same(before[key], after[key])) fields[key] = whole(after[key]) ?? null;
  }
  return fields;
}

export function toWire(ops: Op[]): Wire[] {
  const out: Wire[] = [];
  for (const op of ops) {
    if (op.kind === "name") out.push({ k: "name", name: whole(op.after) });
    else if (op.kind === "page") {
      out.push(op.after ? { k: "page", page: { ...op.after, name: whole(op.after.name) }, new: !op.before } : { k: "delpage", id: op.id });
    } else if (!op.after) out.push({ k: "del", p: op.page, id: op.id });
    else if (!op.before) out.push({ k: "add", p: op.page, e: { ...op.after, text: whole(op.after.text), name: whole(op.after.name) } });
    else {
      const f = changedFields(op.before, op.after);
      if (Object.keys(f).length) out.push({ k: "set", p: op.page, id: op.id, f });
    }
  }
  return out;
}

function patch(element: Element, fields: Record<string, unknown>): Element {
  const next: Record<string, unknown> = { ...element, ...fields };
  for (const key in fields) if (fields[key] === null) delete next[key];
  return next as Element;
}

/**
 * What these changes mean for `doc` as it is right now. Follows the server's
 * rules exactly: edits to things that no longer exist are skipped.
 */
export function resolve(doc: Doc, wires: Wire[]): Op[] {
  const ops: Op[] = [];
  const pages = new Map(doc.pages.map((p) => [p.id, p]));
  const contents = new Map<string, Map<string, Element>>();
  const page = (id: string) => {
    let map = contents.get(id);
    if (!map) contents.set(id, (map = new Map((doc.elements[id] ?? []).map((e) => [e.id, e]))));
    return map;
  };
  let name = doc.name;

  for (const w of wires) {
    switch (w.k) {
      case "name":
        ops.push({ kind: "name", before: name, after: w.name });
        name = w.name;
        break;
      case "page": {
        const before = pages.get(w.page.id);
        if (!before && !w.new) break;
        ops.push({ kind: "page", id: w.page.id, before, after: w.page });
        pages.set(w.page.id, w.page);
        break;
      }
      case "delpage": {
        const before = pages.get(w.id);
        if (!before || pages.size === 1) break;
        ops.push({ kind: "page", id: w.id, before });
        pages.delete(w.id);
        contents.set(w.id, new Map());
        break;
      }
      default: {
        if (!pages.has(w.p)) break;
        const map = page(w.p);
        const id = w.k === "add" ? w.e.id : w.id;
        const before = map.get(id);
        const after = w.k === "add" ? w.e : w.k === "set" ? before && patch(before, w.f) : undefined;
        if (!before && !after) break;
        ops.push({ kind: "element", page: w.p, id, before, after });
        if (after) map.set(id, after);
        else map.delete(id);
      }
    }
  }
  return ops;
}
