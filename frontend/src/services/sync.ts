import type { Activity, ActivityStore } from "../core/activity";
import type { Peer, Person, Presence, PresenceStore } from "../core/presence";
import { reduce, type BoardStore, type Op } from "../core/store";
import type { Doc, Element, Point } from "../core/types";
import { resolve, toWire, type Wire } from "../core/wire";

export type SyncState = "loading" | "saving" | "saved" | "offline";

type Incoming =
  | { t: "sync"; ack: number | null; refused: boolean; you: Person; peers: Peer[]; doc: Doc }
  | { t: "applied"; n: number }
  | { t: "ack"; n: number }
  | { t: "ping" }
  | { t: "ops"; ops: Wire[] }
  | { t: "log"; entries: Activity[] }
  | { t: "presence"; peers: Record<string, Presence> }
  | { t: "join"; peer: Person }
  | { t: "leave"; id: string };

export type SyncOptions = {
  board: string;
  user: string;
  store: BoardStore;
  presence: PresenceStore;
  activity: ActivityStore;
  /** what this user is up to right now */
  local: () => { cursor: Point | null; laser: boolean; live: Element[] };
  onState: (state: SyncState) => void;
  onReady: () => void;
  /** connected again after a break */
  onReturn: () => void;
  onRefused: () => void;
  /** the server showed us the door */
  onEnd: (reason: "logged-out" | "no-access") => void;
};

const PRESENCE_EVERY = 50;
/** the server says something at least every 10 seconds */
const SILENCE = 25_000;
/** but behind a big download or upload on a slow line, that can take a while to arrive */
const LONGEST_SILENCE = 120_000;
const MAX_LIVE = 200;
/** the server refuses more than 256,000 */
const MAX_PRESENCE = 200_000;

/** Split into messages the server accepts, without breaking up the order. */
export function chunk(ops: Wire[], maxOps = 500, maxSize = 1_000_000): Wire[][] {
  const out: Wire[][] = [];
  let size = Infinity;
  for (const op of ops) {
    const length = JSON.stringify(op).length;
    if (size + length > maxSize || out[out.length - 1].length >= maxOps) {
      out.push([]);
      size = 0;
    }
    out[out.length - 1].push(op);
    size += length;
  }
  return out;
}

/** Previews are throwaway: leave out pictures and needless decimals. */
function slim(e: Element): Element {
  const round = (p: Point) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 });
  return { ...e, src: undefined, points: e.points?.map(round) };
}

type Message = {
  n: number;
  ops: Wire[];
  size: number;
  /** the server has put it in its place among everyone's edits, though maybe not saved it yet */
  applied: boolean;
};

/**
 * Edits that were still unsent when the board was closed, waiting for the next
 * visit. In memory as well, since storage may be full or switched off.
 */
const leftovers = new Map<string, Wire[][]>();

function keepLeftovers(key: string, messages: Wire[][]) {
  const all = [...takeLeftovers(key), ...messages];
  leftovers.set(key, all);
  try {
    localStorage.setItem(key, JSON.stringify(all));
  } catch { /* too big: the copy in memory has to do */ }
}

function takeLeftovers(key: string): Wire[][] {
  let found = leftovers.get(key);
  leftovers.delete(key);
  try {
    found ??= JSON.parse(localStorage.getItem(key) ?? "[]") as Wire[][];
    localStorage.removeItem(key);
  } catch { /* nothing usable */ }
  return found ?? [];
}

/**
 * Keeps a board in step with the server.
 *
 * `confirmed` is what the server has. What the user sees is `confirmed` plus
 * their own edits that are still on the way (`outbox`), replayed on top. So
 * edits show instantly, survive a lost connection, and everybody ends up with
 * the server's order.
 *
 * Every edit gets two answers. "applied" comes at once and marks its place
 * among other people's edits; "ack" follows when it is on disk. Until then it
 * stays in the outbox, to be sent again if the connection breaks.
 */
export function connectBoard(options: SyncOptions): () => void {
  const { board, store, presence, activity } = options;
  const url = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/boards/${encodeURIComponent(board)}/ws`;

  let socket: WebSocket | null = null;
  let confirmed: Doc | null = null;
  let outbox: Message[] = [];
  let counter = 0;
  let online = false;
  let ended = false;
  let failures = 0;
  let retry: number | undefined;
  let heardAt = 0;
  let sentPresence = "";
  let nextPresence = 0;
  let rejections = 0;
  let buffered = 0;
  let answeredAt = 0;
  let boardSize = 0;

  const leftoverKey = `whiteboard-unsent:${options.user}:${board}`;
  for (const ops of takeLeftovers(leftoverKey)) outbox.push({ n: ++counter, ops, size: JSON.stringify(ops).length, applied: false });

  const report = () =>
    options.onState(!online ? (confirmed ? "offline" : "loading") : outbox.length ? "saving" : "saved");

  const send = (message: object) => {
    if (online) socket?.send(JSON.stringify(message));
  };
  const sendOps = ({ n, ops }: Message) => send({ t: "ops", n, ops });

  const show = () => {
    if (!confirmed) return;
    const waiting = outbox.filter((m) => !m.applied);
    store.replace(waiting.reduce((doc, m) => reduce(doc, resolve(doc, m.ops)), confirmed));
  };

  const onMessage = (message: Incoming) => {
    heardAt = performance.now();
    if (["sync", "applied", "ack"].includes(message.t)) answeredAt = heardAt;
    switch (message.t) {
      case "sync": {
        const first = !confirmed;
        const sorted: Doc["elements"] = {};
        for (const [page, list] of Object.entries(message.doc.elements)) {
          sorted[page] = list.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : 1));
        }
        confirmed = { ...message.doc, elements: sorted };
        presence.reset(message.you, message.peers);
        sentPresence = "";
        if (message.ack === null) {
          // a new connection: whatever the old one didn't confirm goes out again
          online = true;
          failures = 0;
          for (const m of outbox) m.applied = false;
          show();
          outbox.forEach(sendOps);
        } else {
          outbox = outbox.filter((m) => m.n > message.ack!);
          show();
          if (message.refused) options.onRefused();
        }
        if (first) options.onReady();
        else if (message.ack === null) options.onReturn();
        break;
      }
      case "applied": {
        const mine = outbox.find((m) => m.n === message.n);
        if (!mine || mine.applied) break;
        mine.applied = true;
        confirmed = reduce(confirmed!, resolve(confirmed!, mine.ops));
        break;
      }
      case "ack":
        rejections = 0;
        outbox = outbox.filter((m) => m.n > message.n);
        break;
      case "ops":
        confirmed = reduce(confirmed!, resolve(confirmed!, message.ops));
        show();
        break;
      case "log":
        activity.add(message.entries);
        break;
      case "presence":
        for (const [id, state] of Object.entries(message.peers)) presence.move(id, state);
        break;
      case "join":
        presence.join(message.peer);
        sentPresence = ""; // introduce ourselves
        break;
      case "leave":
        presence.leave(message.id);
        break;
    }
    report();
  };

  const open = () => {
    window.clearTimeout(retry);
    const ws = new WebSocket(url);
    socket = ws;
    heardAt = performance.now();
    ws.onmessage = (e: MessageEvent<string>) => {
      if (socket !== ws) return;
      if (e.data.startsWith('{"t":"sync"')) boardSize = e.data.length;
      onMessage(JSON.parse(e.data) as Incoming);
    };
    ws.onclose = (e) => {
      if (socket === ws) lost(e.code);
    };
  };

  const lost = (code: number) => {
    const old = socket;
    socket = null;
    old?.close();
    online = false;
    presence.reset(null, []);
    if (ended) return;
    if (code === 4401 || code === 4404) {
      ended = true;
      options.onEnd(code === 4401 ? "logged-out" : "no-access");
      return;
    }
    if (code === 1008 && ++rejections >= 3 && outbox.length) {
      // the server can't even read our oldest edit: don't let it hold up the rest
      outbox.shift();
      rejections = 0;
      options.onRefused();
    }
    report();
    // back off, with some randomness: after a restart not everyone should knock at once
    const wait = Math.min(code === 4429 ? 30_000 : 10_000, 400 * 2 ** failures++) * (0.5 + Math.random());
    retry = window.setTimeout(open, wait);
  };

  const offOps = store.onOps((ops: Op[]) => {
    if (!outbox.length) answeredAt = performance.now();
    for (const part of chunk(toWire(ops))) {
      const message = { n: ++counter, ops: part, size: JSON.stringify(part).length, applied: false };
      outbox.push(message);
      sendOps(message);
    }
    report();
  });

  const tick = window.setInterval(() => {
    const now = performance.now();
    // a big picture on a slow line is progress too
    const left = socket?.bufferedAmount ?? 0;
    if (left < buffered) heardAt = answeredAt = now;
    buffered = left;
    // connections can die without a word
    const moving = Math.max(boardSize, outbox.reduce((sum, m) => sum + m.size, 0));
    const patience = online
      ? Math.min(LONGEST_SILENCE, SILENCE + moving / 20) // 20 characters per ms is a very slow line
      : socket?.readyState === 1 ? LONGEST_SILENCE : SILENCE;
    if (socket && now - heardAt > patience) return lost(1006);
    if (online && outbox.length && now - answeredAt > patience) return lost(1006);
    if (!online || !presence.peers.size || now < nextPresence) return;
    const { cursor, laser, live } = options.local();
    const { pageId, selection } = store.getSnapshot();
    const say = (shown: Element[] | null) =>
      JSON.stringify({ t: "presence", page: pageId, cursor, laser, sel: selection.slice(0, MAX_LIVE), live: shown });
    let payload = say(live.length && live.length <= MAX_LIVE ? live.map(slim) : null);
    // too much to preview: others see the result when it's done
    if (payload.length > MAX_PRESENCE) payload = say(null);
    if (payload === sentPresence) return;
    socket?.send(payload);
    sentPresence = payload;
    // long pen strokes and big selections get fewer frames
    nextPresence = now + (payload.length > 20_000 ? 200 : 0);
  }, PRESENCE_EVERY);

  const onOnline = () => {
    if (!socket && !ended) open();
  };
  const onLeave = (e: BeforeUnloadEvent) => {
    store.commit();
    if (outbox.length) e.preventDefault();
  };
  window.addEventListener("online", onOnline);
  window.addEventListener("beforeunload", onLeave);
  const stash = () => {
    if (outbox.length) keepLeftovers(leftoverKey, outbox.map((m) => m.ops));
    outbox = [];
  };
  window.addEventListener("pagehide", stash);
  retry = window.setTimeout(open);

  return () => {
    store.commit();
    ended = true;
    offOps();
    window.clearTimeout(retry);
    window.clearInterval(tick);
    window.removeEventListener("online", onOnline);
    window.removeEventListener("beforeunload", onLeave);
    window.removeEventListener("pagehide", stash);
    stash();
    const ws = socket;
    socket = null;
    ws?.close();
    presence.reset(null, []);
  };
}
