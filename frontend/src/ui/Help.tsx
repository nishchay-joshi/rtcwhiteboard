import { useApp } from "../app/context";
import { COMMANDS, keyLabel } from "../app/commands";

const GESTURES: [string, string][] = [
  ["Space / middle drag", "Pan"],
  ["Ctrl + scroll / pinch", "Zoom"],
  ["Double-click", "Add or edit text"],
  ["Shift + drag", "Keep ratio, snap angle"],
  ["Alt + drag", "Duplicate, or grow from centre"],
  ["Ctrl + drag", "Ignore snapping"],
  ["Tab", "Add connected node"],
  ["Ctrl + arrows", "Add connected node that way"],
  ["Arrows / Shift + arrows", "Nudge by 1 / 10"],
  ["Ctrl + C, X, V", "Copy, cut, paste (images too)"],
];

export default function Help() {
  const app = useApp();
  const close = () => app.ui.set({ help: false });
  const groups = ["Tools", "Edit", "Arrange", "View", "File"];
  return (
    <div className="modal" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="island help" role="dialog" aria-label="Keyboard shortcuts">
        <header><h2>Shortcuts</h2><button className="chip" onClick={close}>Close</button></header>
        <div className="help-grid">
          <section>
            <h3>Gestures</h3>
            {GESTURES.map(([k, v]) => <div key={k}><span>{v}</span><kbd>{k}</kbd></div>)}
          </section>
          {groups.map((g) => (
            <section key={g}>
              <h3>{g}</h3>
              {COMMANDS.filter((c) => c.group === g && c.keys).map((c) => (
                <div key={c.id}><span>{c.label}</span><kbd>{keyLabel(c.keys![0])}</kbd></div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
