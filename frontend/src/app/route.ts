import { useSyncExternalStore } from "react";

export type Route = { name: "boards" } | { name: "board"; id: string } | { name: "join"; token: string };

const CHANGED = "whiteboard:navigate";

export function navigate(path: string, { replace = false } = {}) {
  if (replace) history.replaceState(null, "", path);
  else history.pushState(null, "", path);
  window.dispatchEvent(new Event(CHANGED));
}

export function parseRoute(path: string): Route {
  const [, kind, value] = path.split("/");
  try {
    if (kind === "b" && value) return { name: "board", id: decodeURIComponent(value) };
    if (kind === "join" && value) return { name: "join", token: decodeURIComponent(value) };
  } catch { /* a mangled link */ }
  return { name: "boards" };
}

function subscribe(listener: () => void) {
  window.addEventListener("popstate", listener);
  window.addEventListener(CHANGED, listener);
  return () => {
    window.removeEventListener("popstate", listener);
    window.removeEventListener(CHANGED, listener);
  };
}

export const useRoute = (): Route => parseRoute(useSyncExternalStore(subscribe, () => location.pathname));
