import { useApp, useUI } from "../app/context";
import { runCommand, TOOLS } from "../app/commands";
import Icon from "./Icon";

const BREAK_BEFORE = new Set(["draw", "rectangle", "text", "laser"]);
const STAMPS = ["👍", "❤️", "🔥", "⭐", "✅", "❓", "👀", "🎉", "💡", "🔴", "🟢", "🔵"];

export default function Toolbar() {
  const app = useApp();
  const tool = useUI("tool");
  const stamp = useUI("stamp");

  return (
    <div className="toolbar-wrap">
      <nav className="island toolbar" aria-label="Tools">
        {TOOLS.map((t) => (
          <span key={t.id} className="tool-slot">
            {BREAK_BEFORE.has(t.id) && <i className="sep" />}
            <button
              className={`btn ${tool === t.id ? "active" : ""}`}
              title={`${t.label} (${t.key.toUpperCase()})`}
              aria-label={t.label}
              aria-pressed={tool === t.id}
              onClick={() => app.ui.set({ tool: t.id })}
            >
              <Icon name={t.id} />
              <sub>{t.key.toUpperCase()}</sub>
            </button>
          </span>
        ))}
        <button className="btn" title="Insert image (I)" aria-label="Insert image" onClick={() => runCommand(app, "image")}>
          <Icon name="image" />
        </button>
      </nav>
      {tool === "stamp" && (
        <div className="island stamps">
          {STAMPS.map((s) => (
            <button key={s} className={`btn ${stamp === s ? "active" : ""}`} onClick={() => app.ui.set({ stamp: s })}>{s}</button>
          ))}
        </div>
      )}
    </div>
  );
}
