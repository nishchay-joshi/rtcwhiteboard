import type { BoardStore, Op } from "../core/store";
import { loadDoc, saveDoc } from "./storage";

/**
 * Where ops go and come from. A websocket client only needs to implement this.
 * The default keeps tabs of the same browser in step.
 */
export type Transport = {
  send: (ops: Op[]) => void;
  subscribe: (onOps: (ops: Op[]) => void) => () => void;
};

export function tabTransport(): Transport | null {
  if (typeof BroadcastChannel === "undefined") return null;
  const channel = new BroadcastChannel("whiteboard-ops");
  return {
    send: (ops) => channel.postMessage(ops),
    subscribe: (onOps) => {
      channel.onmessage = (event: MessageEvent<Op[]>) => onOps(event.data);
      return () => channel.close();
    },
  };
}

export type SaveState = "loading" | "saved" | "saving" | "error";

/** Restore, autosave and sync. Returns a teardown function. */
export function connect(store: BoardStore, onState: (s: SaveState) => void, transport = tabTransport()) {
  let timer: number | undefined;
  let ready = false;
  let dead = false;

  const flush = () => {
    window.clearTimeout(timer);
    timer = undefined;
    saveDoc(store.getSnapshot().doc).then(() => onState("saved"), () => onState("error"));
  };
  const schedule = () => {
    onState("saving");
    window.clearTimeout(timer);
    timer = window.setTimeout(flush, 350);
  };
  const onHide = () => { if (timer !== undefined) flush(); };

  const offOps = store.onOps((ops) => {
    transport?.send(ops);
    if (ready) schedule();
  });
  const offRemote = transport?.subscribe((ops) => store.applyRemote(ops));
  window.addEventListener("pagehide", onHide);

  loadDoc()
    .then((doc) => {
      if (dead) return;
      // never clobber something the user already started drawing
      const untouched = Object.values(store.getSnapshot().doc.elements).every((l) => !l.length);
      if (doc?.pages?.length && untouched) store.load(doc, { silent: true });
      ready = true;
      onState("saved");
    })
    .catch(() => { ready = true; onState("error"); });

  return () => {
    dead = true;
    onHide();
    offOps();
    offRemote?.();
    window.removeEventListener("pagehide", onHide);
  };
}
