import { useApp, useBoard, useUI } from "../app/context";
import { COMMANDS, keyLabel } from "../app/commands";
import { copyViaMenu, pasteViaMenu } from "../app/io";

const ON_SELECTION = ["duplicate", "lock", "group", "ungroup", null, "forward", "backward", "front", "back", null, "flip-x", "flip-y", "copy-png", "png", null, "delete"];
const ON_CANVAS = ["select-all", "zoom-fit", "grid", "snap-grid", "image", "present"];

export default function ContextMenu() {
  const app = useApp();
  const menu = useUI("menu");
  const { selection } = useBoard();
  if (!menu) return null;
  const close = () => app.ui.set({ menu: null });
  const rect = document.querySelector("canvas.board")?.getBoundingClientRect();
  const at = app.controller.toWorldPoint({ x: menu.x - (rect?.left ?? 0), y: menu.y - (rect?.top ?? 0) });
  const items = selection.length ? ON_SELECTION : ON_CANVAS;

  const entry = (label: string, run: () => void, key = "") => (
    <button key={label} className="menu-item" onClick={() => { close(); run(); }}>
      <span>{label}</span><kbd>{key}</kbd>
    </button>
  );

  return (
    <div
      className="island menu context"
      style={{ left: menu.x, top: menu.y }}
      ref={(node) => {
        // keep the menu on screen
        if (!node) return;
        node.style.left = `${Math.max(8, Math.min(menu.x, window.innerWidth - node.offsetWidth - 8))}px`;
        node.style.top = `${Math.max(8, Math.min(menu.y, window.innerHeight - node.offsetHeight - 8))}px`;
      }}
    >
      {selection.length > 0 && entry("Copy", () => copyViaMenu(app), keyLabel("mod+c"))}
      {entry("Paste here", () => void pasteViaMenu(app, at), keyLabel("mod+v"))}
      {items.map((id, i) => {
        if (!id) return <hr key={i} />;
        const c = COMMANDS.find((x) => x.id === id)!;
        return entry(c.label, () => c.run(app), keyLabel(c.keys?.[0]));
      })}
    </div>
  );
}
