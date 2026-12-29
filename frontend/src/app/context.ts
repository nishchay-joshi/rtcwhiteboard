import { createContext, useContext, useSyncExternalStore } from "react";
import { BoardStore } from "../core/store";
import { Controller } from "../canvas/controller";
import { UIStore, type UI } from "../core/uiStore";

export function createApp() {
  const store = new BoardStore();
  const ui = new UIStore();
  return { store, ui, controller: new Controller(store, ui) };
}

export type App = ReturnType<typeof createApp>;

export const AppContext = createContext<App | null>(null);

export function useApp(): App {
  const app = useContext(AppContext);
  if (!app) throw new Error("AppContext is missing");
  return app;
}

export function useBoard() {
  const { store } = useApp();
  return useSyncExternalStore(store.subscribe, store.getSnapshot);
}

export function useUI<K extends keyof UI>(key: K): UI[K] {
  const { ui } = useApp();
  return useSyncExternalStore(ui.subscribe, () => ui.get()[key]);
}
