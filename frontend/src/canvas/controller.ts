import type { Bounds, Camera, Element, Point, Tool } from "../core/types";
import { isFreehand, isLinear, isShape, makeElement, hasLabel } from "../core/elements";
import {
  aabb, boundsOfElements, boundsOfPoints, centerOf, containsBounds, dist, intersects, refit,
  toLocal, topHit, toWorld, unionBounds,
} from "../core/geometry";
import { bindTargetAt } from "../core/bindings";
import { cloneElements, withGroups } from "../core/arrange";
import { nextZ, type BoardStore } from "../core/store";
import { recognize } from "../core/recognize";
import { drawBackground, drawElement, images, onImageLoad, THEMES } from "./render";
import type { UIStore } from "../core/uiStore";
import type { Peer, PresenceStore } from "../core/presence";
import { HANDLE_DIRS, resizeMany, resizeSingle, rotateMany, type HandleId } from "./transform";
import { snapBox, type Guide } from "./snapping";

const GRID = 24;
const MIN_ZOOM = 0.05;
const MAX_ZOOM = 8;

type Gesture =
  | { kind: "pan"; last: Point }
  | { kind: "freehand"; points: Point[]; magic: boolean }
  | { kind: "box"; start: Point }
  | { kind: "linear"; start: Point; startBind?: string }
  | { kind: "move"; start: Point; screen: Point; ids: string[]; moved: boolean; duplicate: boolean; clickId: string; copies?: Element[] }
  | { kind: "resize"; handle: HandleId; originals: Element[]; box: Bounds }
  | { kind: "rotate"; originals: Element[]; pivot: Point; from: number }
  | { kind: "endpoint"; handle: "start" | "end" | "bend"; original: Element }
  | { kind: "marquee"; start: Point; base: string[] }
  | { kind: "erase"; ids: Set<string>; last: Point }
  | { kind: "laser" };

type Trail = { p: Point; t: number }[];

const snapValue = (v: number) => Math.round(v / GRID) * GRID;

export class Controller {
  private canvas: HTMLCanvasElement | null = null;
  private gesture: Gesture | null = null;
  private pointers = new Map<number, Point>();
  private draft: Element | null = null;
  private marquee: Bounds | null = null;
  private guides: Guide[] = [];
  private laser: Trail = [];
  private peerLasers = new Map<string, Trail>();
  /** where each peer's cursor is drawn: it glides towards the last position we heard */
  private cursors = new Map<string, Point>();
  private pointer: Point | null = null;
  private pageId = "";
  private bindHint: Element | null = null;
  private frame = 0;
  private cameraAnim = 0;
  spaceDown = false;

  readonly store: BoardStore;
  readonly ui: UIStore;
  readonly presence: PresenceStore;

  constructor(store: BoardStore, ui: UIStore, presence: PresenceStore) {
    this.store = store;
    this.ui = ui;
    this.presence = presence;
  }

  attach(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const offs = [
      this.store.subscribe(this.onBoardChange),
      this.ui.subscribe(this.invalidate),
      this.presence.subscribe(this.invalidate),
      this.presence.onMove(this.onPeerMove),
      onImageLoad(this.invalidate),
    ];
    const observer = new ResizeObserver(this.invalidate);
    observer.observe(canvas);
    // wheel must be non-passive, otherwise ctrl+wheel zooms the whole page
    canvas.addEventListener("wheel", this.onWheel, { passive: false });
    this.invalidate();
    return () => {
      offs.forEach((off) => off());
      observer.disconnect();
      canvas.removeEventListener("wheel", this.onWheel);
      cancelAnimationFrame(this.frame);
      cancelAnimationFrame(this.cameraAnim);
      this.frame = 0;
      this.canvas = null;
    };
  }

  // ───────────────────────── camera ─────────────────────────

  size() {
    return { w: this.canvas?.clientWidth || window.innerWidth, h: this.canvas?.clientHeight || window.innerHeight };
  }

  toScreen(p: Point): Point {
    const { x, y, zoom } = this.ui.get().camera;
    return { x: p.x * zoom + x, y: p.y * zoom + y };
  }

  toWorldPoint(screen: Point): Point {
    const { x, y, zoom } = this.ui.get().camera;
    return { x: (screen.x - x) / zoom, y: (screen.y - y) / zoom };
  }

  private screenPoint(e: { clientX: number; clientY: number }): Point {
    const r = this.canvas!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  viewBounds(): Bounds {
    const a = this.toWorldPoint({ x: 0, y: 0 });
    const { w, h } = this.size();
    const z = this.ui.get().camera.zoom;
    return { x: a.x, y: a.y, w: w / z, h: h / z };
  }

  center = () => centerOf(this.viewBounds());

  zoomAt(zoom: number, at?: Point) {
    const { w, h } = this.size();
    const s = at ?? { x: w / 2, y: h / 2 };
    const world = this.toWorldPoint(s);
    const z = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
    this.ui.set({ camera: { zoom: z, x: s.x - world.x * z, y: s.y - world.y * z } });
  }

  zoomBy = (factor: number) => this.zoomAt(this.ui.get().camera.zoom * factor);

  animateTo(target: Camera, ms = 320) {
    cancelAnimationFrame(this.cameraAnim);
    const from = this.ui.get().camera;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / ms);
      const k = 1 - (1 - t) ** 3;
      this.ui.set({
        camera: {
          x: from.x + (target.x - from.x) * k,
          y: from.y + (target.y - from.y) * k,
          zoom: from.zoom * (target.zoom / from.zoom) ** k,
        },
      });
      if (t < 1) this.cameraAnim = requestAnimationFrame(step);
    };
    this.cameraAnim = requestAnimationFrame(step);
  }

  fit(box: Bounds | null, pad = 32, maxZoom = 1.5) {
    if (!box) return this.animateTo({ x: 0, y: 0, zoom: 1 });
    const { w, h } = this.size();
    // leave room for the floating panels, unless we're presenting
    const chrome = this.ui.get().presenting === null;
    const left = chrome && w > 1000 ? 250 : 0;
    const top = chrome ? 120 : 0;
    const bottom = chrome ? 60 : 0;
    const freeW = w - left;
    const freeH = h - top - bottom;
    const zoom = Math.max(
      MIN_ZOOM,
      Math.min(maxZoom, (freeW - pad * 2) / Math.max(1, box.w), (freeH - pad * 2) / Math.max(1, box.h)),
    );
    const c = centerOf(box);
    this.animateTo({ zoom, x: left + freeW / 2 - c.x * zoom, y: top + freeH / 2 - c.y * zoom });
  }

  fitAll = () => this.fit(boundsOfElements(this.store.getSnapshot().elements));

  fitSelection = () => {
    const { elements, selection } = this.store.getSnapshot();
    this.fit(boundsOfElements(elements.filter((e) => selection.includes(e.id))));
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    cancelAnimationFrame(this.cameraAnim);
    const unit = e.deltaMode === 1 ? 16 : 1;
    const { camera, menu } = this.ui.get();
    if (menu) this.ui.set({ menu: null });
    if (e.ctrlKey || e.metaKey) {
      const d = Math.max(-60, Math.min(60, e.deltaY * unit));
      this.zoomAt(camera.zoom * Math.exp(-d * 0.0032), this.screenPoint(e));
    } else {
      const dx = (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * unit;
      const dy = (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * unit;
      this.ui.set({ camera: { ...camera, x: camera.x - dx, y: camera.y - dy } });
    }
  };

  private onBoardChange = () => {
    const { pageId } = this.store.getSnapshot();
    // someone deleted the page we were drawing on: don't let the stroke land on another one
    if (pageId !== this.pageId && this.gesture) this.abort();
    this.pageId = pageId;
    this.invalidate();
  };

  /** Show changed versions of some elements, touching only what this gesture changes about them. */
  private previewEach(originals: Element[], next: Map<string, Element>) {
    const edits = new Map(originals.map((o) => [o.id, differences(o, next.get(o.id)!)]));
    this.store.preview((all) => all.map((x) => (edits.has(x.id) ? { ...x, ...edits.get(x.id) } : x)));
  }

  // ───────────────────────── other people ─────────────────────────

  /** What to tell the others about this user. */
  activity() {
    const live = this.draft ? [this.draft] : this.store.previewed();
    return { cursor: this.pointer, laser: this.gesture?.kind === "laser", live };
  }

  private onPeerMove = ({ id, presence }: Peer) => {
    if (presence?.laser && presence.cursor) {
      const trail = this.peerLasers.get(id) ?? [];
      trail.push({ p: presence.cursor, t: performance.now() });
      this.peerLasers.set(id, trail);
    }
    this.invalidate();
  };

  goTo(peer: Peer) {
    const { presence } = peer;
    if (!presence) return;
    this.store.setPage(presence.page);
    if (!presence.cursor) return;
    const { w, h } = this.size();
    const { zoom } = this.ui.get().camera;
    this.animateTo({ zoom, x: w / 2 - presence.cursor.x * zoom, y: h / 2 - presence.cursor.y * zoom });
  }

  // ───────────────────────── handles ─────────────────────────

  private selected() {
    const { elements, selection } = this.store.getSnapshot();
    const set = new Set(selection);
    return elements.filter((e) => set.has(e.id));
  }

  /** World positions of the grab points for the current selection. */
  private handles(): { id: HandleId; p: Point }[] {
    const list = this.selected();
    if (!list.length || list.every((e) => e.locked)) return [];
    const zoom = this.ui.get().camera.zoom;
    const single = list.length === 1 ? list[0] : null;

    if (single && isLinear(single) && single.points && single.points.length > 1) {
      const [a, b] = [single.points[0], single.points[single.points.length - 1]];
      const mid = { x: (a.x + b.x) / 2 + (single.bend?.x ?? 0), y: (a.y + b.y) / 2 + (single.bend?.y ?? 0) };
      return [
        { id: "start", p: toWorld(single, a) },
        { id: "bend", p: toWorld(single, mid) },
        { id: "end", p: toWorld(single, b) },
      ];
    }

    const box = single ? { x: 0, y: 0, w: single.w, h: single.h } : boundsOfElements(list)!;
    const place = (p: Point) => (single ? toWorld(single, p) : p);
    const out: { id: HandleId; p: Point }[] = (Object.entries(HANDLE_DIRS) as [HandleId, [number, number]][])
      // edge handles get in the way of tiny things
      .filter(([, [hx, hy]]) => (hx && hy) || (hx ? box.h : box.w) * zoom > 36)
      .map(([id, [hx, hy]]) => ({ id, p: place({ x: box.x + (box.w * (hx + 1)) / 2, y: box.y + (box.h * (hy + 1)) / 2 }) }));
    out.push({ id: "rotate", p: place({ x: box.x + box.w / 2, y: box.y - 28 / zoom }) });
    return out;
  }

  private handleAt(world: Point, coarse: boolean) {
    const { zoom } = this.ui.get().camera;
    const radius = (coarse ? 16 : 9) / zoom;
    // on something tiny the handles cover everything, so its inside always means "move"
    const [only, ...rest] = this.selected();
    if (only && !rest.length && !isLinear(only) && Math.min(only.w, only.h) * zoom < 32) {
      const p = toLocal(only, world);
      if (p.x > 0 && p.y > 0 && p.x < only.w && p.y < only.h) return undefined;
    }
    return this.handles().find((h) => dist(h.p, world) <= radius);
  }

  // ───────────────────────── pointer ─────────────────────────

  private activeTool(e: { button: number }): Tool {
    return this.spaceDown || e.button === 1 ? "hand" : this.ui.get().tool;
  }

  onPointerDown = (e: PointerEvent) => {
    if (!this.canvas || e.button === 2) return;
    e.preventDefault();
    this.ui.set({ menu: null });
    cancelAnimationFrame(this.cameraAnim);
    (document.activeElement as HTMLElement | null)?.blur?.();
    this.canvas.setPointerCapture(e.pointerId);
    const screen = this.screenPoint(e);
    this.pointers.set(e.pointerId, screen);
    if (this.pointers.size === 2) return this.abort();
    if (this.pointers.size > 2) return;

    const tool = this.activeTool(e);
    const p = this.toWorldPoint(screen);
    const ui = this.ui.get();
    const { elements, selection } = this.store.getSnapshot();
    const tol = 6 / ui.camera.zoom;
    const snap = (v: Point) => (ui.snapGrid && !e.altKey ? { x: snapValue(v.x), y: snapValue(v.y) } : v);

    if (ui.presenting !== null && tool !== "laser") return;

    switch (tool) {
      case "hand":
        this.gesture = { kind: "pan", last: screen };
        this.canvas.style.cursor = "grabbing";
        return;
      case "laser":
        this.gesture = { kind: "laser" };
        this.laser.push({ p, t: performance.now() });
        break;
      case "eraser":
        this.gesture = { kind: "erase", ids: new Set(), last: p };
        this.erase(p);
        break;
      case "draw":
      case "highlight":
      case "magic":
        this.gesture = { kind: "freehand", points: [p], magic: tool === "magic" };
        this.draft = makeElement(tool === "highlight" ? "highlight" : "draw", ui.style, {
          points: [p],
          fill: "none",
          ...(tool === "highlight" ? { stroke: ui.style.stroke === "ink" ? "#ffd43b" : ui.style.stroke } : {}),
        });
        break;
      case "text":
        this.startText(snap(p));
        return;
      case "sticky": {
        const at = snap({ x: p.x - 90, y: p.y - 90 });
        this.create(makeElement("sticky", ui.style, {
          x: at.x, y: at.y, w: 180, h: 180, fill: ui.stickyColor, stroke: "ink", opacity: 1,
        }), true);
        return;
      }
      case "stamp":
        this.store.change((all) => [...all, makeElement("stamp", ui.style, {
          x: p.x - 24, y: p.y - 24, w: 48, h: 48, text: ui.stamp, z: nextZ(all), opacity: 1,
        })]);
        return;
      case "line":
      case "arrow": {
        const target = bindTargetAt(elements, p, tol);
        const start = target ? p : snap(p);
        this.gesture = { kind: "linear", start, startBind: target?.id };
        this.draft = makeElement(tool, ui.style, { x: start.x, y: start.y, fill: "none", points: [{ x: 0, y: 0 }, { x: 0, y: 0 }] });
        break;
      }
      case "select": {
        const handle = this.handleAt(p, e.pointerType === "touch");
        const list = this.selected().filter((x) => !x.locked);
        if (handle) {
          if (handle.id === "rotate") {
            const pivot = centerOf(list.length === 1 ? list[0] : boundsOfElements(list)!);
            this.gesture = { kind: "rotate", originals: list, pivot, from: Math.atan2(p.y - pivot.y, p.x - pivot.x) };
          } else if (handle.id === "start" || handle.id === "end" || handle.id === "bend") {
            this.gesture = { kind: "endpoint", handle: handle.id, original: list[0] };
          } else {
            this.gesture = { kind: "resize", handle: handle.id, originals: list, box: boundsOfElements(list)! };
          }
          break;
        }
        let hit = topHit(elements, p, tol);
        // anywhere inside a multi-selection's box drags the whole lot
        if (!hit && selection.length > 1) {
          const box = boundsOfElements(this.selected());
          if (box && containsBounds(box, { x: p.x, y: p.y, w: 0, h: 0 }) && !e.shiftKey) {
            hit = this.selected()[0];
          }
        }
        if (!hit) {
          if (!e.shiftKey) this.store.select([]);
          this.gesture = { kind: "marquee", start: p, base: e.shiftKey ? selection : [] };
          break;
        }
        const members = e.ctrlKey || e.metaKey ? [hit.id] : withGroups(elements, [hit.id]);
        let next = selection;
        if (e.shiftKey) {
          next = selection.includes(hit.id)
            ? selection.filter((id) => !members.includes(id))
            : [...selection, ...members];
        } else if (!selection.includes(hit.id)) next = members;
        this.store.select(next);
        if (next.includes(hit.id)) {
          this.gesture = { kind: "move", start: p, screen, ids: next, moved: false, duplicate: e.altKey, clickId: hit.id };
        }
        break;
      }
      case "frame":
      default:
        this.gesture = { kind: "box", start: snap(p) };
        this.draft = makeElement(tool, ui.style, {
          x: snap(p).x, y: snap(p).y,
          ...(tool === "frame"
            ? { name: `Frame ${elements.filter((x) => x.type === "frame").length + 1}`, fill: "none", opacity: 1 }
            : {}),
        });
    }
    this.invalidate();
  };

  onPointerMove = (e: PointerEvent) => {
    if (!this.canvas) return;
    const screen = this.screenPoint(e);
    const previous = this.pointers.get(e.pointerId);

    if (this.pointers.size === 2 && previous) return this.pinch(e.pointerId, screen);
    if (previous) this.pointers.set(e.pointerId, screen);

    const p = this.toWorldPoint(screen);
    this.pointer = p;
    const g = this.gesture;
    if (!g) return this.updateCursor(p);

    const ui = this.ui.get();
    const zoom = ui.camera.zoom;
    const snapping = ui.snapGrid && !(e.ctrlKey || e.metaKey);
    const snap = (v: Point) => (snapping ? { x: snapValue(v.x), y: snapValue(v.y) } : v);

    switch (g.kind) {
      case "pan": {
        const c = ui.camera;
        this.ui.set({ camera: { ...c, x: c.x + screen.x - g.last.x, y: c.y + screen.y - g.last.y } });
        g.last = screen;
        break;
      }
      case "laser":
        this.laser.push({ p, t: performance.now() });
        break;
      case "erase":
        this.erase(p);
        break;
      case "freehand": {
        const events = e.getCoalescedEvents?.() ?? [];
        for (const ev of events.length ? events : [e]) {
          const q = this.toWorldPoint(this.screenPoint(ev));
          if (dist(q, g.points[g.points.length - 1]) * zoom >= 1.2) g.points.push(q);
        }
        this.draft = { ...this.draft!, points: [...g.points] };
        break;
      }
      case "box": {
        const q = snap(p);
        let w = q.x - g.start.x;
        let h = q.y - g.start.y;
        if (e.shiftKey) {
          const s = Math.max(Math.abs(w), Math.abs(h));
          w = s * (Math.sign(w) || 1);
          h = s * (Math.sign(h) || 1);
        }
        const x0 = e.altKey ? g.start.x - w : g.start.x;
        const y0 = e.altKey ? g.start.y - h : g.start.y;
        const x1 = g.start.x + w;
        const y1 = g.start.y + h;
        this.draft = { ...this.draft!, x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
        break;
      }
      case "linear": {
        const target = bindTargetAt(this.store.getSnapshot().elements, p, 6 / zoom);
        this.bindHint = target && target.id !== g.startBind ? target : null;
        let q = this.bindHint ? p : snap(p);
        if (e.shiftKey) q = constrainAngle(g.start, q);
        this.draft = refit(
          { ...this.draft!, x: g.start.x, y: g.start.y, w: 0, h: 0 },
          [{ x: 0, y: 0 }, { x: q.x - g.start.x, y: q.y - g.start.y }],
        );
        break;
      }
      case "move":
        this.move(g, p, screen, e);
        break;
      case "resize": {
        const q = snap(p);
        const map = g.originals.length === 1
          ? new Map([[g.originals[0].id, resizeSingle(g.originals[0], g.handle, q, e.shiftKey, e.altKey)]])
          : resizeMany(g.originals, g.box, g.handle, q, e.shiftKey, e.altKey);
        this.previewEach(g.originals, map);
        break;
      }
      case "rotate": {
        let delta = Math.atan2(p.y - g.pivot.y, p.x - g.pivot.x) - g.from;
        if (e.shiftKey) {
          const step = Math.PI / 12;
          const base = g.originals.length === 1 ? g.originals[0].rot : 0;
          delta = Math.round((base + delta) / step) * step - base;
        }
        const map = rotateMany(g.originals, g.pivot, delta);
        this.previewEach(g.originals, map);
        break;
      }
      case "endpoint":
        this.dragEndpoint(g, p, e.shiftKey, snap);
        break;
      case "marquee": {
        this.marquee = boundsOfPoints([g.start, p]);
        const { elements } = this.store.getSnapshot();
        const inside = elements
          .filter((x) => !x.locked && (x.type === "frame" ? containsBounds(this.marquee!, aabb(x)) : intersects(this.marquee!, aabb(x))))
          .map((x) => x.id);
        this.store.select(withGroups(elements, [...new Set([...g.base, ...inside])]));
        break;
      }
    }
    this.invalidate();
  };

  private move(g: Extract<Gesture, { kind: "move" }>, p: Point, screen: Point, e: PointerEvent) {
    if (!g.moved && dist(screen, g.screen) < 3) return;
    const ui = this.ui.get();

    if (!g.moved) {
      g.moved = true;
      const { elements } = this.store.getSnapshot();
      let ids = elements.filter((x) => g.ids.includes(x.id) && !x.locked).map((x) => x.id);
      // frames carry whatever sits inside them
      for (const f of elements.filter((x) => x.type === "frame" && ids.includes(x.id))) {
        const box = aabb(f);
        const inside = elements.filter((x) => x.id !== f.id && !x.locked && containsBounds(box, aabb(x))).map((x) => x.id);
        ids = [...new Set([...ids, ...inside])];
      }
      if (g.duplicate && ids.length) {
        const copies = cloneElements(elements.filter((x) => ids.includes(x.id)), 0, 0, nextZ(elements));
        // kept in the same preview as the move, so one undo removes the lot
        g.copies = copies;
        this.store.preview((all) => [...all, ...copies]);
        this.store.select(copies.map((c) => c.id));
        ids = copies.map((c) => c.id);
      }
      g.ids = ids;
    }
    if (!g.ids.length) return;

    let dx = p.x - g.start.x;
    let dy = p.y - g.start.y;
    if (e.shiftKey) {
      if (Math.abs(dx) > Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    const moving = new Set(g.ids);

    this.store.preview((original) => {
      const all = g.copies ? [...original, ...g.copies] : original;
      const movers = all.filter((x) => moving.has(x.id));
      const box = boundsOfElements(movers);
      this.guides = [];
      if (box && !(e.ctrlKey || e.metaKey)) {
        if (ui.snapGrid) {
          dx = snapValue(box.x + dx) - box.x;
          dy = snapValue(box.y + dy) - box.y;
        } else if (ui.guides) {
          const view = this.viewBounds();
          const others = all
            .filter((x) => !moving.has(x.id) && !isLinear(x) && !isFreehand(x))
            .map(aabb)
            .filter((b) => intersects(view, b));
          const s = snapBox({ ...box, x: box.x + dx, y: box.y + dy }, others, 6 / ui.camera.zoom);
          dx += s.dx;
          dy += s.dy;
          this.guides = s.guides;
        }
      }
      return all.map((x) => {
        if (!moving.has(x.id)) return x;
        const next = { ...x, x: x.x + dx, y: x.y + dy };
        // dragging a connector away from its anchors detaches it
        if (x.startBind && !moving.has(x.startBind)) next.startBind = undefined;
        if (x.endBind && !moving.has(x.endBind)) next.endBind = undefined;
        return next;
      });
    });
  }

  private dragEndpoint(
    g: Extract<Gesture, { kind: "endpoint" }>,
    p: Point,
    shift: boolean,
    snap: (v: Point) => Point,
  ) {
    const o = g.original;
    const pts = o.points!;
    let next: Element;
    if (g.handle === "bend") {
      const [a, b] = [pts[0], pts[pts.length - 1]];
      const local = toLocal(o, p);
      let bend: Point | undefined = { x: local.x - (a.x + b.x) / 2, y: local.y - (a.y + b.y) / 2 };
      if (Math.hypot(bend.x, bend.y) < 8 / this.ui.get().camera.zoom) bend = undefined;
      next = { ...o, bend };
    } else {
      const atStart = g.handle === "start";
      const other = atStart ? o.endBind : o.startBind;
      const target = bindTargetAt(this.store.getSnapshot().elements, p, 6 / this.ui.get().camera.zoom, o.id);
      const bind = target && target.id !== other ? target : undefined;
      this.bindHint = bind ?? null;
      let q = bind ? p : snap(p);
      const fixed = toWorld(o, pts[atStart ? pts.length - 1 : 0]);
      if (shift) q = constrainAngle(fixed, q);
      const local = toLocal(o, q);
      const points = pts.map((pt, i) => (i === (atStart ? 0 : pts.length - 1) ? local : pt));
      next = { ...refit(o, points), ...(atStart ? { startBind: bind?.id } : { endBind: bind?.id }) };
    }
    this.previewEach([o], new Map([[o.id, next]]));
  }

  private erase(p: Point) {
    const g = this.gesture;
    if (g?.kind !== "erase") return;
    const { elements } = this.store.getSnapshot();
    const zoom = this.ui.get().camera.zoom;
    const tol = 8 / zoom;
    // walk the whole segment so fast swipes don't skip over thin lines
    const steps = Math.max(1, Math.ceil(dist(g.last, p) / tol));
    for (let i = 1; i <= steps; i++) {
      const q = { x: g.last.x + ((p.x - g.last.x) * i) / steps, y: g.last.y + ((p.y - g.last.y) * i) / steps };
      const hit = topHit(elements.filter((x) => !x.locked && !g.ids.has(x.id)), q, tol);
      if (hit) withGroups(elements, [hit.id]).forEach((id) => g.ids.add(id));
    }
    g.last = p;
  }

  private pinch(id: number, screen: Point) {
    const [a0, b0] = [...this.pointers.values()];
    this.pointers.set(id, screen);
    const [a1, b1] = [...this.pointers.values()];
    const m0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 };
    const m1 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
    const c = this.ui.get().camera;
    const world = this.toWorldPoint(m0);
    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, (c.zoom * dist(a1, b1)) / (dist(a0, b0) || 1)));
    this.ui.set({ camera: { zoom, x: m1.x - world.x * zoom, y: m1.y - world.y * zoom } });
  }

  onPointerUp = (e: PointerEvent) => {
    this.pointers.delete(e.pointerId);
    const g = this.gesture;
    if (!g) return;
    this.gesture = null;
    const draft = this.draft;
    this.draft = null;
    this.guides = [];
    this.marquee = null;
    const zoom = this.ui.get().camera.zoom;

    switch (g.kind) {
      case "freehand": {
        const ink = refit({ ...draft!, x: 0, y: 0, w: 0, h: 0 }, g.points);
        this.store.change((all) => [...all, { ...ink, z: nextZ(all) }]);
        // a second step, so one undo gives the original drawing back
        const found = g.magic ? this.idealShape(g.points) : null;
        if (found) this.store.change((all) => all.map((x) => (x.id === ink.id ? { ...found, id: x.id, z: x.z } : x)));
        break;
      }
      case "box": {
        let el = draft!;
        if (el.w * zoom < 6 && el.h * zoom < 6) {
          const [w, h] = el.type === "frame" ? [640, 360] : [140, 100];
          el = { ...el, x: el.x - w / 2, y: el.y - h / 2, w, h };
        }
        this.create(el);
        break;
      }
      case "linear": {
        const end = this.bindHint?.id;
        this.bindHint = null;
        if (Math.hypot(draft!.w, draft!.h) * zoom > 6) this.create({ ...draft!, startBind: g.startBind, endBind: end });
        break;
      }
      case "erase":
        if (g.ids.size) this.store.change((all) => all.filter((x) => !g.ids.has(x.id)));
        break;
      case "move":
        this.store.commit();
        // a plain click on one member of a multi-selection narrows to it
        if (!g.moved && !e.shiftKey && g.ids.length > 1) {
          this.store.select(withGroups(this.store.getSnapshot().elements, [g.clickId]));
        }
        break;
      case "resize":
      case "rotate":
      case "endpoint":
        this.bindHint = null;
        this.store.commit();
        break;
    }
    if (this.canvas) this.canvas.style.cursor = "";
    this.updateCursor(this.toWorldPoint(this.screenPoint(e)));
    this.invalidate();
  };

  onPointerLeave = () => {
    this.pointer = null;
  };

  /** Throw away the in-flight gesture (Escape, or a second finger landing). */
  abort = () => {
    this.gesture = null;
    this.draft = null;
    this.marquee = null;
    this.bindHint = null;
    this.guides = [];
    this.store.cancel();
    this.invalidate();
  };

  get busy() {
    return this.gesture !== null;
  }

  onDoubleClick = (e: MouseEvent) => {
    if (!this.canvas || this.ui.get().tool !== "select") return;
    const p = this.toWorldPoint(this.screenPoint(e));
    const bend = this.handleAt(p, false);
    const [only] = this.selected();
    if (bend?.id === "bend" && only.bend) {
      this.store.change((all) => all.map((x) => (x.id === only.id ? { ...x, bend: undefined } : x)));
      return;
    }
    const hit = topHit(this.store.getSnapshot().elements, p, 6 / this.ui.get().camera.zoom);
    if (!hit) this.startText(p);
    else if (hasLabel(hit) && !hit.locked) {
      this.store.select([hit.id]);
      this.ui.set({ editing: { id: hit.id, isNew: false } });
    }
  };

  onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
    if (!this.canvas) return;
    const { elements, selection } = this.store.getSnapshot();
    const hit = topHit(elements, this.toWorldPoint(this.screenPoint(e)), 6 / this.ui.get().camera.zoom);
    if (hit && !selection.includes(hit.id)) this.store.select(withGroups(elements, [hit.id]));
    if (!hit) this.store.select([]);
    this.ui.set({ menu: { x: e.clientX, y: e.clientY } });
  };

  // ───────────────────────── creation ─────────────────────────

  create(el: Element, edit = false) {
    const { id } = el;
    if (edit) {
      // add as a preview so that "create + type" undoes as one step
      this.store.preview((all) => [...all, { ...el, z: nextZ(all) }]);
      this.ui.set({ editing: { id, isNew: true } });
    } else {
      this.store.change((all) => [...all, { ...el, z: nextZ(all) }]);
    }
    this.store.select([id]);
    if (!this.ui.get().keepTool) this.ui.set({ tool: "select" });
  }

  private startText(p: Point) {
    const { style } = this.ui.get();
    const h = style.fontSize * 1.3;
    this.create(makeElement("text", style, { x: p.x, y: p.y - h / 2, w: 12, h, autoWidth: true, fill: "none" }), true);
  }

  private idealShape(points: Point[]): Element | null {
    const found = recognize(points);
    if (!found) return null;
    const { style } = this.ui.get();
    if ("box" in found) return makeElement(found.type, style, { ...found.box, rot: found.rot });
    return refit(makeElement(found.type, style, { fill: "none" }), [found.from, found.to]);
  }

  /** Mind-map / flowchart helper: sibling node in a direction, already wired up. */
  addConnected(dx: number, dy: number) {
    const [from, ...rest] = this.selected();
    if (!from || rest.length || !(isShape(from.type) || from.type === "sticky")) return false;
    const { elements } = this.store.getSnapshot();
    let x = from.x + dx * (from.w + 80);
    let y = from.y + dy * (from.h + 80);
    // fan out if that slot is taken
    while (elements.some((o) => o.type !== "frame" && intersects({ x, y, w: from.w, h: from.h }, aabb(o)) && !isLinear(o))) {
      x += dy ? from.w + 32 : 0;
      y += dx ? from.h + 32 : 0;
    }
    const node: Element = { ...from, id: makeElement("text", this.ui.get().style).id, x, y, text: "", rot: 0, groupId: undefined, seed: from.seed + 1 };
    const link = makeElement("arrow", this.ui.get().style, {
      fill: "none", startBind: from.id, endBind: node.id,
      points: [{ x: 0, y: 0 }, { x: dx * 80, y: dy * 80 }], x: centerOf(from).x, y: centerOf(from).y,
      w: Math.abs(dx * 80), h: Math.abs(dy * 80),
    });
    this.store.change((all) => {
      const z = nextZ(all);
      return [...all, { ...node, z }, { ...link, z: z + 1 }];
    });
    this.store.select([node.id]);
    const view = this.viewBounds();
    if (!containsBounds(view, aabb(node))) this.fit(unionBounds([aabb(from), aabb(node)]), 60, this.ui.get().camera.zoom);
    return true;
  }

  private updateCursor(p: Point) {
    if (!this.canvas) return;
    let cursor = "";
    const tool = this.spaceDown ? "hand" : this.ui.get().tool;
    if (tool === "select") {
      const handle = this.handleAt(p, false);
      if (handle) {
        cursor = handle.id === "rotate" ? "grab" : HANDLE_DIRS[handle.id] ? resizeCursor(handle.id, this.selected()) : "pointer";
      } else if (topHit(this.store.getSnapshot().elements, p, 6 / this.ui.get().camera.zoom)) cursor = "move";
    }
    this.canvas.style.cursor = cursor;
  }

  // ───────────────────────── rendering ─────────────────────────

  invalidate = () => {
    if (!this.frame) this.frame = requestAnimationFrame(this.render);
  };

  private render = () => {
    this.frame = 0;
    const canvas = this.canvas;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = window.devicePixelRatio || 1;
    const { w, h } = this.size();
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    const ui = this.ui.get();
    const theme = THEMES[ui.dark ? "dark" : "light"];
    const { x, y, zoom } = ui.camera;
    const view = this.viewBounds();
    const px = 1 / zoom;

    ctx.setTransform(dpr * zoom, 0, 0, dpr * zoom, dpr * x, dpr * y);
    drawBackground(ctx, view, zoom, ui.presenting === null ? ui.grid : "none", theme);

    const { elements, pageId } = this.store.getSnapshot();
    const peers = [...this.presence.peers.values()].filter((peer) => peer.presence?.page === pageId);
    const live = new Map(peers.flatMap((peer) => peer.presence!.live ?? []).map((el) => [el.id, el]));
    const erasing = this.gesture?.kind === "erase" ? this.gesture.ids : null;
    for (const saved of elements) {
      let el = live.get(saved.id) ?? saved;
      live.delete(saved.id);
      if (el.type === "image" && !el.src) el = { ...el, src: saved.src }; // pictures aren't sent along with every move
      const b = aabb(el);
      const margin = el.strokeWidth * 6 + 40;
      if (!intersects(view, { x: b.x - margin, y: b.y - margin, w: b.w + margin * 2, h: b.h + margin * 2 })) continue;
      ctx.globalAlpha = erasing?.has(el.id) ? 0.2 : 1;
      drawElement(ctx, el, theme, images, ui.editing?.id === el.id);
    }
    ctx.globalAlpha = 1;
    for (const el of live.values()) drawElement(ctx, el, theme, images);
    if (this.draft) drawElement(ctx, this.draft, theme, images);

    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 1.5 * px;

    if (ui.presenting === null && !ui.editing) this.drawSelection(ctx, px, theme.bg, theme.accent);

    if (this.bindHint) {
      const b = aabb(this.bindHint);
      ctx.lineWidth = 3 * px;
      ctx.globalAlpha = 0.55;
      ctx.strokeRect(b.x - 6 * px, b.y - 6 * px, b.w + 12 * px, b.h + 12 * px);
      ctx.globalAlpha = 1;
    }
    if (this.guides.length) {
      ctx.save();
      ctx.strokeStyle = "#f0468c";
      ctx.lineWidth = px;
      ctx.beginPath();
      for (const g of this.guides) {
        ctx.moveTo(g.from.x, g.from.y);
        ctx.lineTo(g.to.x, g.to.y);
      }
      ctx.stroke();
      ctx.restore();
    }
    if (this.marquee) {
      const m = this.marquee;
      ctx.fillStyle = theme.accent;
      ctx.globalAlpha = 0.09;
      ctx.fillRect(m.x, m.y, m.w, m.h);
      ctx.globalAlpha = 1;
      ctx.lineWidth = px;
      ctx.strokeRect(m.x, m.y, m.w, m.h);
    }
    this.laser = this.drawLaser(ctx, px, this.laser, "#ff2d55");
    for (const [id, trail] of this.peerLasers) {
      const rest = this.drawLaser(ctx, px, trail, this.presence.peers.get(id)?.color ?? "#ff2d55");
      if (rest.length) this.peerLasers.set(id, rest);
      else this.peerLasers.delete(id);
    }
    this.drawPeers(ctx, px, peers, elements);
  };

  private drawPeers(ctx: CanvasRenderingContext2D, px: number, peers: Peer[], elements: Element[]) {
    for (const id of this.cursors.keys()) if (!peers.some((p) => p.id === id)) this.cursors.delete(id);
    ctx.save();
    ctx.lineWidth = 1.5 * px;
    for (const { id, name, color, presence } of peers) {
      const { sel, cursor, live } = presence!;
      ctx.strokeStyle = ctx.fillStyle = color;
      if (sel.length) {
        const picked = new Set(sel);
        for (const saved of elements) {
          if (!picked.has(saved.id)) continue;
          const b = aabb(live?.find((x) => x.id === saved.id) ?? saved);
          ctx.strokeRect(b.x - 4 * px, b.y - 4 * px, b.w + 8 * px, b.h + 8 * px);
        }
      }
      if (!cursor) {
        this.cursors.delete(id);
        continue;
      }
      const at = this.cursors.get(id) ?? cursor;
      const left = dist(at, cursor);
      // updates come 20 times a second: ease between them
      const next = left < px || left > 2000 * px ? cursor : { x: at.x + (cursor.x - at.x) * 0.35, y: at.y + (cursor.y - at.y) * 0.35 };
      this.cursors.set(id, next);
      if (next !== cursor) this.invalidate();

      ctx.save();
      ctx.translate(next.x, next.y);
      ctx.scale(px, px);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(5, 17);
      ctx.lineTo(8.5, 9.5);
      ctx.lineTo(16, 6.5);
      ctx.closePath();
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fill();
      ctx.font = "600 12px Inter, system-ui, sans-serif";
      const label = name.length > 24 ? `${name.slice(0, 23)}…` : name;
      const width = ctx.measureText(label).width + 14;
      ctx.beginPath();
      ctx.roundRect(12, 17, width, 21, 7);
      ctx.fill();
      ctx.fillStyle = "#fff";
      ctx.textBaseline = "middle";
      ctx.fillText(label, 19, 28);
      ctx.restore();
    }
    ctx.restore();
  }

  private drawSelection(ctx: CanvasRenderingContext2D, px: number, bg: string, accent: string) {
    const list = this.selected();
    if (!list.length) return;
    const single = list.length === 1 ? list[0] : null;
    ctx.save();
    ctx.lineWidth = px;
    for (const el of list) {
      if (isLinear(el) && single) continue;
      ctx.save();
      ctx.translate(el.x + el.w / 2, el.y + el.h / 2);
      ctx.rotate(el.rot);
      ctx.setLineDash(el.locked ? [4 * px, 4 * px] : []);
      ctx.globalAlpha = single ? 1 : 0.5;
      ctx.strokeRect(-el.w / 2 - 3 * px, -el.h / 2 - 3 * px, el.w + 6 * px, el.h + 6 * px);
      ctx.restore();
    }
    if (!single) {
      const b = boundsOfElements(list)!;
      ctx.setLineDash([5 * px, 4 * px]);
      ctx.strokeRect(b.x, b.y, b.w, b.h);
    }
    ctx.setLineDash([]);
    ctx.lineWidth = 1.5 * px;
    for (const { id, p } of this.handles()) {
      ctx.beginPath();
      if (id === "rotate" || id === "start" || id === "end" || id === "bend") {
        ctx.arc(p.x, p.y, (id === "bend" ? 4 : 5.5) * px, 0, Math.PI * 2);
      } else ctx.rect(p.x - 4.5 * px, p.y - 4.5 * px, 9 * px, 9 * px);
      ctx.fillStyle = id === "bend" ? accent : bg;
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  /** Draws a fading trail and returns the part that is still visible. */
  private drawLaser(ctx: CanvasRenderingContext2D, px: number, trail: Trail, color: string): Trail {
    const now = performance.now();
    const fresh = trail.filter((l) => now - l.t < 900);
    if (!fresh.length) return fresh;
    ctx.save();
    ctx.lineCap = "round";
    ctx.strokeStyle = ctx.shadowColor = color;
    ctx.shadowBlur = 12;
    for (let i = 1; i < fresh.length; i++) {
      const a = fresh[i - 1];
      const b = fresh[i];
      if (b.t - a.t > 160) continue;
      const life = 1 - (now - b.t) / 900;
      ctx.globalAlpha = life;
      ctx.lineWidth = (2 + 5 * life) * px;
      ctx.beginPath();
      ctx.moveTo(a.p.x, a.p.y);
      ctx.lineTo(b.p.x, b.p.y);
      ctx.stroke();
    }
    ctx.restore();
    this.invalidate();
    return fresh;
  }
}

function differences(before: Element, after: Element): Partial<Element> {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof Element>;
  return Object.fromEntries([...keys].filter((k) => before[k] !== after[k]).map((k) => [k, after[k]]));
}

function constrainAngle(from: Point, to: Point): Point {
  const step = Math.PI / 12;
  const a = Math.round(Math.atan2(to.y - from.y, to.x - from.x) / step) * step;
  const len = dist(from, to);
  return { x: from.x + Math.cos(a) * len, y: from.y + Math.sin(a) * len };
}

function resizeCursor(handle: HandleId, selection: Element[]) {
  const [hx, hy] = HANDLE_DIRS[handle]!;
  const rot = selection.length === 1 ? selection[0].rot : 0;
  const deg = ((((Math.atan2(hy, hx) + rot) * 180) / Math.PI) % 180 + 180) % 180;
  return ["ew-resize", "nwse-resize", "ns-resize", "nesw-resize"][Math.round(deg / 45) % 4];
}
