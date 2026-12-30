import { useState } from "react";
import { COMMANDS, keyLabel, runCommand, startPresentation } from "../app/commands";
import { useApp, useBoard, useUI } from "../app/context";
import { navigate } from "../app/route";
import type { SyncState } from "../services/sync";
import Icon from "./Icon";
import People from "./People";
import { useSession } from "./session";
import Share from "./Share";
import Timer from "./Timer";

const MENU = ["boards", null, "open", "save", "image", "png", "svg", "copy-png", null, "activity", "grid", "snap-grid", "guides", "dark", "minimap", "help", null, "clear"];
const SYNC_TEXT: Record<SyncState, string> = { loading: "Connecting…", saving: "Saving…", saved: "Saved", offline: "Offline: keep this tab open" };

export default function TopBar({ board, sync }: { board: string; sync: SyncState }) {
  const app = useApp();
  const { user, askLogin } = useSession();
  const { doc } = useBoard();
  const dark = useUI("dark");
  const [menu, setMenu] = useState<"main" | "templates" | "share" | null>(null);
  const toggle = (name: typeof menu) => setMenu(menu === name ? null : name);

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
          <button className="btn" aria-label="Main menu" onClick={() => toggle("main")}><Icon name="menu" /></button>
          {menu === "main" && (
            <div className="island menu">{MENU.map((id, i) => (id ? item(id) : <hr key={i} />))}</div>
          )}
        </div>
        <button className="btn" title="All boards" aria-label="All boards" onClick={() => navigate("/")}><Icon name="home" /></button>
        <input className="board-name" aria-label="Board name" maxLength={200} value={doc.name} onChange={(e) => app.store.rename(e.target.value)} />
        <span className={`save-state ${sync}`}><i />{SYNC_TEXT[sync]}</span>
      </div>

      <div className="island top-right">
        <People />
        {user.guest && <button className="btn wide guest" title={`You are here as ${user.name}`} onClick={askLogin}>Sign up</button>}
        <div className="popover-host templates">
          <button className="btn wide" onClick={() => toggle("templates")}>Templates</button>
          {menu === "templates" && (
            <div className="island menu right">{COMMANDS.filter((c) => c.group === "Templates").map((c) => item(c.id))}</div>
          )}
        </div>
        <Timer />
        <button className="btn" title="Search and commands (Ctrl+K)" aria-label="Command palette" onClick={() => runCommand(app, "palette")}><Icon name="search" /></button>
        <button className="btn" title="Toggle theme" aria-label="Toggle theme" onClick={() => runCommand(app, "dark")}><Icon name={dark ? "sun" : "moon"} /></button>
        <button className="btn" title="Present frames" aria-label="Present" onClick={() => startPresentation(app)}><Icon name="play" size={16} /></button>
        <div className="popover-host">
          <button className="btn primary" onClick={() => toggle("share")}><Icon name="users" size={15} />Share</button>
          {menu === "share" && <Share board={board} />}
        </div>
      </div>
    </>
  );
}
