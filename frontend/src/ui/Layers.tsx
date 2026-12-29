import { useState } from "react";
import { useApp, useBoard } from "../app/context";
import type { Element } from "../core/types";
import { withGroups } from "../core/arrange";
import Icon from "./Icon";

const label = (e: Element) => e.text.split("\n")[0].slice(0, 30) || e.name || e.type[0].toUpperCase() + e.type.slice(1);

const iconFor = (e: Element) => e.type;

export default function Layers() {
  const app = useApp();
  const { elements, selection } = useBoard();
  const [dragged, setDragged] = useState<string | null>(null);

  const moveTo = (targetId: string) => {
    if (!dragged || dragged === targetId) return;
    app.store.change((all) => {
      const next = [...all];
      const from = next.findIndex((e) => e.id === dragged);
      const to = next.findIndex((e) => e.id === targetId);
      if (from < 0 || to < 0) return all;
      next.splice(to, 0, ...next.splice(from, 1));
      return next.map((e, i) => (e.z === i + 1 ? e : { ...e, z: i + 1 }));
    });
  };

  return (
    <aside className="island layers" aria-label="Layers">
      <h2>Layers <small>{elements.length}</small></h2>
      <div className="layer-list">
        {!elements.length && <p>Nothing here yet.</p>}
        {[...elements].reverse().map((e) => (
          <div
            key={e.id}
            className={`layer ${selection.includes(e.id) ? "active" : ""}`}
            draggable
            onDragStart={() => setDragged(e.id)}
            onDragOver={(ev) => ev.preventDefault()}
            onDrop={(ev) => { ev.preventDefault(); moveTo(e.id); setDragged(null); }}
          >
            <button
              className="layer-name"
              onClick={(ev) => {
                const ids = withGroups(elements, [e.id]);
                app.store.select(ev.shiftKey ? [...new Set([...selection, ...ids])] : ids);
                app.ui.set({ tool: "select" });
              }}
              onDoubleClick={() => app.controller.fitSelection()}
            >
              <Icon name={iconFor(e)} size={14} />
              <span>{label(e)}</span>
            </button>
            <button
              aria-label={e.locked ? "Unlock" : "Lock"}
              className={e.locked ? "on" : ""}
              onClick={() => app.store.change((all) => all.map((x) => (x.id === e.id ? { ...x, locked: !x.locked } : x)))}
            >
              <Icon name={e.locked ? "lock" : "unlock"} size={13} />
            </button>
            <button aria-label="Delete layer" onClick={() => app.store.change((all) => all.filter((x) => x.id !== e.id))}>
              <Icon name="close" size={13} />
            </button>
          </div>
        ))}
      </div>
    </aside>
  );
}
