import { useApp, useBoard, useUI } from "../app/context";
import { runCommand } from "../app/commands";
import Icon from "./Icon";

export default function BottomBar() {
  const app = useApp();
  const { doc, pageId, canUndo, canRedo } = useBoard();
  const zoom = useUI("camera").zoom;
  const layers = useUI("layers");
  const activity = useUI("activity");
  const minimap = useUI("minimap");

  return (
    <>
      <div className="island bottom-left">
        <button className="btn" title="Undo (Ctrl+Z)" aria-label="Undo" disabled={!canUndo} onClick={app.store.undo}><Icon name="undo" /></button>
        <button className="btn" title="Redo (Ctrl+Shift+Z)" aria-label="Redo" disabled={!canRedo} onClick={app.store.redo}><Icon name="redo" /></button>
        <i className="sep" />
        <button className="btn" title="Zoom out" aria-label="Zoom out" onClick={() => runCommand(app, "zoom-out")}><Icon name="minus" /></button>
        <button className="btn wide mono" title="Reset zoom" onClick={() => runCommand(app, "zoom-100")}>{Math.round(zoom * 100)}%</button>
        <button className="btn" title="Zoom in" aria-label="Zoom in" onClick={() => runCommand(app, "zoom-in")}><Icon name="plus" /></button>
        <button className="btn" title="Zoom to fit (Shift+1)" aria-label="Zoom to fit" onClick={() => runCommand(app, "zoom-fit")}><Icon name="fit" /></button>
      </div>

      <div className="island pages" aria-label="Pages">
        {doc.pages.map((page) => (
          <span key={page.id} className={`page ${page.id === pageId ? "active" : ""}`}>
            <button
              title="Double-click to rename"
              onClick={() => app.store.setPage(page.id)}
              onDoubleClick={() => {
                const name = window.prompt("Page name", page.name)?.trim().slice(0, 200);
                if (name) app.store.renamePage(page.id, name);
              }}
            >
              {page.name}
            </button>
            {doc.pages.length > 1 && page.id === pageId && (
              <button aria-label={`Delete ${page.name}`} title="Delete page (undoable)" onClick={() => app.store.removePage(page.id)}>×</button>
            )}
          </span>
        ))}
        <button className="btn" title="New page" aria-label="New page" onClick={app.store.addPage}><Icon name="plus" size={15} /></button>
      </div>

      <div className="island bottom-right">
        <button className={`btn ${activity ? "active" : ""}`} title="Activity (Alt+A)" aria-label="Activity" onClick={() => runCommand(app, "activity")}><Icon name="history" /></button>
        <button className={`btn ${layers ? "active" : ""}`} title="Layers (Alt+L)" aria-label="Layers" onClick={() => runCommand(app, "layers")}><Icon name="layers" /></button>
        <button className={`btn ${minimap ? "active" : ""}`} title="Minimap (Alt+M)" aria-label="Minimap" onClick={() => runCommand(app, "minimap")}><Icon name="map" /></button>
        <button className="btn" title="Shortcuts (?)" aria-label="Keyboard shortcuts" onClick={() => runCommand(app, "help")}><Icon name="help" /></button>
      </div>
    </>
  );
}
