import { useState } from "react";
import { useApp, useBoard, useUI } from "../app/context";
import type { SaveState } from "../services/sync";
import { COMMANDS, keyLabel, runCommand, startPresentation } from "../app/commands";
import Icon from "./Icon";
import Timer from "./Timer";

const MENU = ["open", "save", "image", "png", "svg", "copy-png", null, "grid", "snap-grid", "guides", "dark", "minimap", "help", null, "clear"];
const SAVE_TEXT: Record<SaveState, string> = { loading: "Loading…", saving: "Saving…", saved: "Saved", error: "Not saved" };

export default function TopBar({ save }: { save: SaveState }) {
  const app = useApp();
  const { doc } = useBoard();
  const dark = useUI("dark");
  const [menu, setMenu] = useState<"main" | "templates" | null>(null);

  const item = (id: string) => {
    const c = COMMANDS.find((x) => x.id === id)!;
    return (
      <button key={id} className="menu-item" onClick={() => { setMenu(null); c.run(app); }}>
        <span>{c.label.replace("Template: ", "")}</span>
        <kbd>{keyLabel(c.keys?.[0])}</kbd>
      </button>
    );
  };

  return (
    <>
      {menu && <div className="scrim" onPointerDown={() => setMenu(null)} />}
      <div className="island top-left">
        <div className="popover-host">
          <button className="btn" aria-label="Main menu" onClick={() => setMenu(menu === "main" ? null : "main")}><Icon name="menu" /></button>
          {menu === "main" && (
            <div className="island menu">{MENU.map((id, i) => (id ? item(id) : <hr key={i} />))}</div>
          )}
        </div>
        <input className="board-name" aria-label="Board name" value={doc.name} onChange={(e) => app.store.rename(e.target.value)} />
        <span className={`save-state ${save}`} title={SAVE_TEXT[save]}><i />{SAVE_TEXT[save]}</span>
      </div>

      <div className="island top-right">
        <div className="popover-host">
          <button className="btn wide" onClick={() => setMenu(menu === "templates" ? null : "templates")}>Templates</button>
          {menu === "templates" && (
            <div className="island menu right">{COMMANDS.filter((c) => c.group === "Templates").map((c) => item(c.id))}</div>
          )}
        </div>
        <Timer />
        <button className="btn" title="Search and commands (Ctrl+K)" aria-label="Command palette" onClick={() => runCommand(app, "palette")}><Icon name="search" /></button>
        <button className="btn" title="Toggle theme" aria-label="Toggle theme" onClick={() => runCommand(app, "dark")}><Icon name={dark ? "sun" : "moon"} /></button>
        <button className="btn primary" onClick={() => startPresentation(app)}><Icon name="play" size={14} />Present</button>
      </div>
    </>
  );
}
