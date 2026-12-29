import { useEffect, useRef, useState } from "react";
import { useApp, useBoard } from "../app/context";
import { COMMANDS, keyLabel } from "../app/commands";
import { boundsOfElements } from "../core/geometry";

type Entry = { id: string; label: string; hint: string; run: () => void };

/** Ctrl+K: every command, plus full-text search over the board. */
export default function Palette() {
  const app = useApp();
  const { elements, selection } = useBoard();
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);
  const q = query.trim().toLowerCase();
  const close = () => app.ui.set({ palette: false });

  const commands: Entry[] = COMMANDS.filter(
    (c) => c.id !== "palette" && (!c.needsSelection || selection.length) && `${c.group} ${c.label}`.toLowerCase().includes(q),
  ).map((c) => ({ id: c.id, label: c.label, hint: keyLabel(c.keys?.[0]) || c.group, run: () => c.run(app) }));

  const found: Entry[] = q
    ? elements
        .filter((e) => e.text.toLowerCase().includes(q))
        .map((e) => ({
          id: e.id,
          label: `“${e.text.replace(/\s+/g, " ").slice(0, 60)}”`,
          hint: `Jump to ${e.type}`,
          run: () => {
            app.store.select([e.id]);
            app.controller.fit(boundsOfElements([e]));
          },
        }))
    : [];

  const entries = [...found, ...commands];
  const active = Math.min(index, Math.max(0, entries.length - 1));

  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const pick = (entry?: Entry) => {
    if (!entry) return;
    close();
    entry.run();
  };

  return (
    <div className="modal" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className="island palette" role="dialog" aria-label="Command palette">
        <input
          autoFocus
          placeholder="Search commands or text on the board…"
          value={query}
          onChange={(e) => { setQuery(e.target.value); setIndex(0); }}
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
            else if (e.key === "Enter") { e.preventDefault(); pick(entries[active]); }
            else if (e.key === "ArrowDown") { e.preventDefault(); setIndex((active + 1) % Math.max(1, entries.length)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setIndex((active - 1 + entries.length) % Math.max(1, entries.length)); }
          }}
        />
        <div className="palette-list" ref={listRef}>
          {entries.map((entry, i) => (
            <button key={entry.id} className={`menu-item ${i === active ? "active" : ""}`} onClick={() => pick(entry)}>
              <span>{entry.label}</span>
              <kbd>{entry.hint}</kbd>
            </button>
          ))}
          {!entries.length && <p>No matches</p>}
        </div>
      </div>
    </div>
  );
}
