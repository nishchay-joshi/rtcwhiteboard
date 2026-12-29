import { useCallback, useEffect, useRef, useState } from "react";
import BoardCanvas from "../canvas/BoardCanvas";
import Toolbar from "../toolbar/Toolbar";
import PropertiesPanel from "../panels/PropertiesPanel";
import LayersPanel from "../panels/LayersPanel";
import { useBoard } from "../../features/board/useBoard";
import { exportJson, exportSvg, importJson } from "../../features/board/serialization";
import { boundsOf } from "../../features/board/geometry";
import type { Tool } from "../../features/board/types";
import "./whiteboard.css";

const download = (name: string, content: string, type: string) => {
  const a = document.createElement("a");
  const url = URL.createObjectURL(new Blob([content], { type }));
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
};

export default function Whiteboard() {
  const { state, update, commit, undo, redo } = useBoard();
  const addImage = useRef<(f: File) => void>(() => {});
  const fileRef = useRef<HTMLInputElement>(null);
  const [showLayers, setShowLayers] = useState(true);

  const setImageHandler = useCallback((fn: (file: File) => void) => {
    addImage.current = fn;
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      const target = e.target;

      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
      ) {
        return;
      }

      if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) {
          redo();
        } else {
          undo();
        }
        return;
      }

      if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
        return;
      }

      if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        update({ selectedIds: state.objects.map((o) => o.id) });
        return;
      }

      if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        const copies = state.objects
          .filter((o) => state.selectedIds.includes(o.id))
          .map((o) => ({
            ...o,
            id: crypto.randomUUID(),
            x: o.x + 24,
            y: o.y + 24,
            groupId: undefined,
          }));
        commit([...state.objects, ...copies]);
        update({ selectedIds: copies.map((o) => o.id) });
        return;
      }

      if (e.key === "Delete" || e.key === "Backspace") {
        commit(state.objects.filter((o) => !state.selectedIds.includes(o.id)));
        update({ selectedIds: [] });
        return;
      }

      if (mod && e.shiftKey && e.key.toLowerCase() === "g") {
        e.preventDefault();
        commit(
          state.objects.map((o) =>
            state.selectedIds.includes(o.id)
              ? { ...o, groupId: undefined }
              : o
          )
        );
        return;
      }

      if (mod && e.key.toLowerCase() === "g") {
        e.preventDefault();
        const groupId = crypto.randomUUID();
        commit(
          state.objects.map((o) =>
            state.selectedIds.includes(o.id) ? { ...o, groupId } : o
          )
        );
        return;
      }

      if (!mod) {
        const map: Partial<Record<string, Tool>> = {
          v: "select",
          h: "hand",
          p: "pen",
          e: "eraser",
          r: "rectangle",
          o: "ellipse",
          l: "line",
          a: "arrow",
          d: "diamond",
          t: "triangle",
          x: "text",
          n: "sticky",
        };
        if (map[e.key.toLowerCase()]) update({ tool: map[e.key.toLowerCase()] });
      }
    };

    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [state, undo, redo, commit, update]);

  const moveLayer = (id: string, dir: number) => {
    const arr = [...state.objects];
    const i = arr.findIndex((o) => o.id === id);
    const j = Math.max(0, Math.min(arr.length - 1, i + dir));
    if (i < 0 || i === j) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    commit(arr);
  };

  const fit = () => {
    if (!state.objects.length) {
      update({ viewport: { x: 0, y: 0, zoom: 1 } });
      return;
    }

    const bounds = state.objects.map(boundsOf);
    const minX = Math.min(...bounds.map((item) => item.x));
    const minY = Math.min(...bounds.map((item) => item.y));
    const maxX = Math.max(...bounds.map((item) => item.x + item.width));
    const maxY = Math.max(...bounds.map((item) => item.y + item.height));
    const w = maxX - minX;
    const h = maxY - minY;
    const viewportElement = document.querySelector(".canvas-wrap");
    const viewportWidth = viewportElement?.clientWidth ?? window.innerWidth - 500;
    const viewportHeight = viewportElement?.clientHeight ?? window.innerHeight - 180;
    const z = Math.min(
      1.5,
      Math.max(
        0.2,
        Math.min(
          (viewportWidth - 100) / (w + 100),
          (viewportHeight - 100) / (h + 100)
        )
      )
    );

    update({
      viewport: {
        zoom: z,
        x: (viewportWidth - w * z) / 2 - minX * z,
        y: (viewportHeight - h * z) / 2 - minY * z,
      },
    });
  };

  const exportPng = () => {
    const c = document.querySelector(".board-canvas") as HTMLCanvasElement | null;
    if (!c) return;
    const a = document.createElement("a");
    a.download = "whiteboard.png";
    a.href = c.toDataURL("image/png");
    a.click();
  };

  return (
    <main className="whiteboard-app">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">W</div>
          <div>
            <strong>Workspace</strong>
            <small>Untitled board</small>
          </div>
        </div>

        <div className="top-actions">
          <button onClick={undo}>Undo</button>
          <button onClick={redo}>Redo</button>
          <button
            onClick={() =>
              update({
                viewport: {
                  ...state.viewport,
                  zoom: Math.max(0.2, state.viewport.zoom / 1.2),
                },
              })
            }
          >
            −
          </button>
          <span>{Math.round(state.viewport.zoom * 100)}%</span>
          <button
            onClick={() =>
              update({
                viewport: {
                  ...state.viewport,
                  zoom: Math.min(4, state.viewport.zoom * 1.2),
                },
              })
            }
          >
            +
          </button>
          <button onClick={fit}>Fit</button>
          <button onClick={() => setShowLayers((v) => !v)}>Layers</button>
          <button onClick={() => fileRef.current?.click()}>Add image</button>
          <button
            onClick={() =>
              download("board.json", exportJson(state.objects), "application/json")
            }
          >
            JSON
          </button>
          <button
            onClick={() =>
              download("board.svg", exportSvg(state.objects), "image/svg+xml")
            }
          >
            SVG
          </button>
          <button onClick={exportPng}>PNG</button>
          <button onClick={() => document.getElementById("board-import")?.click()}>
            Import
          </button>
          <input
            id="board-import"
            hidden
            type="file"
            accept="application/json"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) {
                try {
                  commit(await importJson(f));
                } catch {
                  alert("Could not import this board file");
                }
              }
            }}
          />
          <input
            ref={fileRef}
            hidden
            type="file"
            accept="image/*"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) addImage.current(f);
              e.currentTarget.value = "";
            }}
          />
        </div>
      </header>

      <div className="workspace">
        <Toolbar tool={state.tool} onTool={(tool) => update({ tool })} />
        <section className="canvas-wrap">
          <BoardCanvas
            state={state}
            update={update}
            commit={commit}
            onReady={setImageHandler}
          />
          <div className="canvas-hint">
            {state.tool.toUpperCase()} · {state.objects.length} objects · Space +
            drag to pan · Ctrl + scroll to zoom
          </div>
        </section>
        {showLayers && (
          <LayersPanel
            objects={state.objects}
            selected={state.selectedIds}
            onSelect={(id) => update({ selectedIds: [id], tool: "select" })}
            onMove={moveLayer}
            onDelete={(id) =>
              commit(state.objects.filter((o) => o.id !== id))
            }
          />
        )}
        <PropertiesPanel state={state} update={update} commit={commit} />
      </div>

      <footer className="statusbar">
        <span>All changes stored locally in this session</span>
        <span>{state.selectedIds.length} selected</span>
      </footer>
    </main>
  );
}
