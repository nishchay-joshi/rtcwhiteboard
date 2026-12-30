import { createContext, useContext, useSyncExternalStore } from "react";
import { BoardStore } from "../core/store";
import { Controller } from "../canvas/controller";
import { ActivityStore } from "../core/activity";
import { PresenceStore } from "../core/presence";
import { UIStore, type UI } from "../core/uiStore";

export function createApp() {
  const store = new BoardStore();
  const ui = new UIStore();
  const presence = new PresenceStore();
  const activity = new ActivityStore();
  return { store, ui, presence, activity, controller: new Controller(store, ui, presence) };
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

export function usePeople() {
  const { presence } = useApp();
  return useSyncExternalStore(presence.subscribe, presence.getPeople);
}

export function useActivity() {
  const { activity } = useApp();
  return useSyncExternalStore(activity.subscribe, activity.get);
}
