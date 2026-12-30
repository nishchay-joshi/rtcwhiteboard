import { useEffect, useRef, useState } from "react";
import { AppContext, createApp, useApp, useBoard, useUI } from "../app/context";
import { useShortcuts } from "../app/shortcuts";
import { api } from "../services/api";
import { connectBoard, type SyncState } from "../services/sync";
import ActivityPanel from "./Activity";
import BottomBar from "./BottomBar";
import Canvas from "./Canvas";
import ContextMenu from "./ContextMenu";
import Help from "./Help";
import Layers from "./Layers";
import Minimap from "./Minimap";
import Palette from "./Palette";
import Presentation from "./Presentation";
import { useSession } from "./session";
import StylePanel from "./StylePanel";
import TextEditor from "./TextEditor";
import Toolbar from "./Toolbar";
import TopBar from "./TopBar";

type Props = { id: string; onNoAccess: () => void };

function Workspace({ id, onNoAccess }: Props) {
  const app = useApp();
  const { user, setUser } = useSession();
  const [sync, setSync] = useState<SyncState>("loading");
  const userId = user.id;
  const [attempt, setAttempt] = useState(0);
  const presenting = useUI("presenting") !== null;
  const layers = useUI("layers");
  const activity = useUI("activity");
  const minimap = useUI("minimap");
  const palette = useUI("palette");
  const help = useUI("help");
  const toast = useUI("toast");
  const tool = useUI("tool");
  const { elements, doc } = useBoard();

  useShortcuts(app);

  const end = useRef<(reason: "logged-out" | "no-access") => void>(() => {});
  useEffect(() => {
    end.current = (reason) => {
      // logging in from another tab changes who we are here too: then just connect again
      api.me().then(
        (now) => {
          if (reason === "no-access" && now?.id === user.id) return onNoAccess();
          setUser(now);
          setAttempt((n) => n + 1);
        },
        () => setUser(null),
      );
    };
  });
  useEffect(
    () =>
      connectBoard({
        board: id,
        user: userId,
        store: app.store,
        presence: app.presence,
        activity: app.activity,
        local: () => app.controller.activity(),
        onState: setSync,
        onReady: () => { if (app.store.getSnapshot().elements.length) app.controller.fitAll(); },
        onReturn: () => void api.activity(id).then((list) => app.activity.add(list), () => undefined),
        onRefused: () => app.ui.toast("The server refused that change, so it was undone"),
        onEnd: (reason) => end.current(reason),
      }),
    [app, id, userId, attempt],
  );
  useEffect(() => {
    document.title = `${doc.name || "Untitled board"} · Whiteboard`;
    return () => { document.title = "Whiteboard"; };
  }, [doc.name]);

  return (
    <main className="app">
      <Canvas />
      <TextEditor />
      {presenting ? (
        <Presentation />
      ) : (
        <>
          {sync !== "loading" && !elements.length && tool === "select" && (
            <div className="welcome">
              <h1>Make something.</h1>
              <p>Pick a tool, double-click to type, or drop an image. <kbd>Ctrl K</kbd> does everything.</p>
            </div>
          )}
          <TopBar board={id} sync={sync} />
          <Toolbar />
          <StylePanel />
          <BottomBar />
          {layers && <Layers />}
          {activity && <ActivityPanel board={id} />}
          {minimap && !layers && !activity && <Minimap />}
          <ContextMenu />
          {palette && <Palette />}
          {help && <Help />}
        </>
      )}
      {sync === "loading" && <div className="loading" role="status">Opening board…</div>}
      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}

function ThemeSync() {
  const dark = useUI("dark");
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);
  return null;
}

export default function Board(props: Props) {
  const [app] = useState(createApp);
  return (
    <AppContext.Provider value={app}>
      <ThemeSync />
      <Workspace {...props} />
    </AppContext.Provider>
  );
}
