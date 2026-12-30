import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ActivityStore } from "../src/core/activity";
import { PresenceStore } from "../src/core/presence";
import { BoardStore, emptyDoc, reduce } from "../src/core/store";
import type { Doc } from "../src/core/types";
import { resolve, type Wire } from "../src/core/wire";
import { chunk, connectBoard } from "../src/services/sync";
import { box, random } from "./helpers";

/** A stand-in for the backend, with a network that delays messages and drops connections. */
class Server {
  doc: Doc = emptyDoc();
  sockets = new Set<FakeSocket>();

  receive(from: FakeSocket, raw: string) {
    const message = JSON.parse(raw) as { t: string; n: number; ops: Wire[] };
    if (message.t !== "ops") return;
    const applied = message.ops.filter((w) => {
      // "delete" of something already gone counts as applied, like on the real server
      const ops = resolve(this.doc, [w]);
      this.doc = reduce(this.doc, ops);
      return ops.length > 0 || (w.k === "del" && this.doc.elements[w.p]) || (w.k === "delpage" && !this.doc.elements[w.id]);
    });
    if (applied.length) for (const s of this.sockets) if (s !== from) s.deliver({ t: "ops", ops: applied });
    from.deliver({ t: "applied", n: message.n });
    // the answer waits for the disk, while other people's edits don't
    setTimeout(() => from.deliver(applied.length < message.ops.length ? this.sync(message.n) : { t: "ack", n: message.n }), 40);
  }

  sync = (ack: number | null) => ({ t: "sync", ack, refused: false, you: { id: "me", user: "u", name: "n", guest: false, color: "#000" }, peers: [], doc: this.doc });
}

let server: Server;
let delay: () => number;

class FakeSocket {
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: ((e: { code: number }) => void) | null = null;
  private open = true;
  private arrivals = { up: 0, down: 0 };

  constructor() {
    const ping = setInterval(() => (this.open ? this.deliver({ t: "ping" }) : clearInterval(ping)), 10_000);
    this.later("up", () => {
      server.sockets.add(this);
      this.deliver(server.sync(null));
    });
  }

  /** Delayed, but in order, as TCP does. */
  private later(way: "up" | "down", fn: () => void) {
    this.arrivals[way] = Math.max(this.arrivals[way], Date.now() + delay());
    setTimeout(() => this.open && fn(), this.arrivals[way] - Date.now());
  }

  send(raw: string) { this.later("up", () => server.receive(this, raw)); }
  deliver(message: object) {
    const data = JSON.stringify(message);
    this.later("down", () => this.onmessage?.({ data }));
  }
  drop(code = 1006) {
    this.open = false;
    server.sockets.delete(this);
    this.onclose?.({ code });
  }
  close() {
    this.open = false;
    server.sockets.delete(this);
  }
}

function client(overrides = {}) {
  const store = new BoardStore();
  const states: string[] = [];
  const ended: string[] = [];
  const stop = connectBoard({
    board: "b", user: "u", store, presence: new PresenceStore(), activity: new ActivityStore(),
    local: () => ({ cursor: null, laser: false, live: [] }),
    onState: (s) => states.push(s), onReady: () => {}, onReturn: () => {}, onRefused: () => {}, onEnd: (r) => ended.push(r),
    ...overrides,
  });
  return { store, states, ended, stop };
}

/** Compare meaning, not key order or `undefined` fields. */
const canonical = (doc: Doc) =>
  JSON.parse(JSON.stringify({ ...doc, elements: Object.fromEntries(Object.entries(doc.elements).sort(([a], [b]) => (a < b ? -1 : 1))) }));

beforeEach(() => {
  vi.useFakeTimers();
  server = new Server();
  delay = () => 5;
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("location", { protocol: "http:", host: "x" });
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("addEventListener", () => {});
  vi.stubGlobal("removeEventListener", () => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("connection", () => {
  it("sends edits made while offline once it is back", async () => {
    const a = client();
    await vi.advanceTimersByTimeAsync(50);
    [...server.sockets][0].drop();
    expect(a.states.at(-1)).toBe("offline");
    a.store.change(() => [box("a")]);
    expect(server.doc.elements["page-1"]).toEqual([]);
    await vi.advanceTimersByTimeAsync(5000);
    expect(server.doc.elements["page-1"].map((e) => e.id)).toEqual(["a"]);
    expect(a.states.at(-1)).toBe("saved");
    a.stop();
  });

  it("notices a connection that died silently", async () => {
    const a = client();
    await vi.advanceTimersByTimeAsync(50);
    const dead = [...server.sockets][0];
    dead.send = () => {};
    a.store.change(() => [box("a")]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(server.doc.elements["page-1"]).toHaveLength(1);
    a.stop();
  });

  it("notices when nothing is happening because nothing gets through", async () => {
    const a = client();
    await vi.advanceTimersByTimeAsync(50);
    const [dead] = server.sockets;
    dead.deliver = () => {};
    await vi.advanceTimersByTimeAsync(40_000);
    expect([...server.sockets]).not.toContain(dead);
    expect(a.states.at(-1)).toBe("saved");
    a.stop();
  });

  it("sends what was left when the board is opened again", async () => {
    const a = client();
    await vi.advanceTimersByTimeAsync(50);
    [...server.sockets][0].drop();
    a.store.change(() => [box("a")]);
    a.stop();
    const b = client();
    await vi.advanceTimersByTimeAsync(500);
    expect(server.doc.elements["page-1"].map((e) => e.id)).toEqual(["a"]);
    expect(b.store.getSnapshot().elements).toHaveLength(1);
    b.stop();
  });

  it("does not get stuck on an edit the server can't read", async () => {
    let refused = 0;
    const a = client({ onRefused: () => refused++ });
    await vi.advanceTimersByTimeAsync(50);
    const receive = server.receive.bind(server);
    server.receive = (from, raw) => (raw.includes("poison") ? from.drop(1008) : receive(from, raw));
    a.store.change(() => [box("poison")]);
    a.store.change((all) => [...all, box("fine", { z: 2 })]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(server.doc.elements["page-1"].map((e) => e.id)).toEqual(["fine"]);
    expect(refused).toBe(1);
    a.stop();
  });

  it.each([[4401, "logged-out"], [4404, "no-access"]])("stops for good on %i", async (code, reason) => {
    const a = client();
    await vi.advanceTimersByTimeAsync(50);
    [...server.sockets][0].drop(code);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(a.ended).toEqual([reason]);
    expect(server.sockets.size).toBe(0);
    a.stop();
  });
});

describe("everyone ends up with the same board", () => {
  it.each(Array.from({ length: 60 }, (_, i) => i))("random edits on a bad network, seed %i", async (seed) => {
    const r = random(seed);
    delay = () => r.between(1, 300);
    const clients = Array.from({ length: 4 }, () => client());
    await vi.advanceTimersByTimeAsync(2000);

    for (let step = 0; step < 120; step++) {
      const { store } = r.pick(clients);
      const { elements, doc } = store.getSnapshot();
      const target = elements.length ? r.pick(elements).id : "";
      const action = r.int(13);
      if (action < 3) store.change((all) => [...all, box(`${seed}-${step}`, { z: step })]);
      else if (action < 6) store.change((all) => all.map((e) => (e.id === target ? { ...e, x: step } : e)));
      else if (action < 7) store.change((all) => all.map((e) => (e.id === target ? { ...e, fill: `#${step}`, locked: r.next() < 0.5 || undefined } : e)));
      else if (action < 8) store.change((all) => all.filter((e) => e.id !== target));
      else if (action === 8) store.undo();
      else if (action === 9) store.redo();
      else if (action === 10) store.preview((all) => all.map((e) => (e.id === target ? { ...e, y: step } : e)));
      else if (action === 11) store.setPage(r.pick(doc.pages).id);
      else if (r.next() < 0.5) store.addPage();
      else store.removePage(r.pick(doc.pages).id);
      if (r.next() < 0.04 && server.sockets.size) r.pick([...server.sockets]).drop();
      await vi.advanceTimersByTimeAsync(r.between(0, 200));
    }
    clients.forEach((c) => c.store.commit());
    await vi.advanceTimersByTimeAsync(60_000);

    for (const c of clients) {
      expect(c.states.at(-1)).toBe("saved");
      expect(canonical(c.store.getSnapshot().doc)).toEqual(canonical(server.doc));
      c.stop();
    }
  });
});

it("splits big changes without reordering them", () => {
  const ops: Wire[] = Array.from({ length: 1200 }, (_, i) => ({ k: "del", p: "p", id: String(i) }));
  const parts = chunk(ops);
  expect(parts.map((p) => p.length)).toEqual([500, 500, 200]);
  expect(parts.flat()).toEqual(ops);
  expect(chunk([{ k: "name", name: "x".repeat(2_000_000) }, ops[0]])).toHaveLength(2);
  expect(chunk([])).toEqual([]);
});
