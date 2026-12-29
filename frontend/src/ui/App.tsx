import { useEffect, useState } from "react";
import { AppContext, createApp, useApp, useBoard, useUI } from "../app/context";
import { connect, type SaveState } from "../services/sync";
import { useShortcuts } from "../app/shortcuts";
import Canvas from "./Canvas";
import TextEditor from "./TextEditor";
import Toolbar from "./Toolbar";
import StylePanel from "./StylePanel";
import TopBar from "./TopBar";
import BottomBar from "./BottomBar";
import Layers from "./Layers";
import Minimap from "./Minimap";
import Palette from "./Palette";
import Help from "./Help";
import ContextMenu from "./ContextMenu";
import Presentation from "./Presentation";

function Board() {
  const app = useApp();
  const [save, setSave] = useState<SaveState>("loading");
  const dark = useUI("dark");
  const presenting = useUI("presenting") !== null;
  const layers = useUI("layers");
  const minimap = useUI("minimap");
  const palette = useUI("palette");
  const help = useUI("help");
  const toast = useUI("toast");
  const tool = useUI("tool");
  const empty = useBoard().elements.length === 0;

  useShortcuts(app);
  useEffect(() => connect(app.store, setSave), [app]);
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);

  return (
    <main className="app">
      <Canvas />
      <TextEditor />
      {presenting ? (
        <Presentation />
      ) : (
        <>
          {empty && tool === "select" && (
            <div className="welcome">
              <h1>Make something.</h1>
              <p>Pick a tool, double-click to type, or drop an image. <kbd>Ctrl K</kbd> does everything.</p>
            </div>
          )}
          <TopBar save={save} />
          <Toolbar />
          <StylePanel />
          <BottomBar />
          {layers && <Layers />}
          {minimap && !layers && <Minimap />}
          <ContextMenu />
          {palette && <Palette />}
          {help && <Help />}
        </>
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </main>
  );
}

export default function App() {
  const [app] = useState(createApp);
  return (
    <AppContext.Provider value={app}>
      <Board />
    </AppContext.Provider>
  );
}
