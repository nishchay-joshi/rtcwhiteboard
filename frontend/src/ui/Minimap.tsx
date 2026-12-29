import { useEffect, useRef, type PointerEvent } from "react";
import { useApp, useBoard, useUI } from "../app/context";
import { aabb, boundsOfElements, unionBounds } from "../core/geometry";
import { paintColor, THEMES } from "../canvas/render";
import type { Bounds } from "../core/types";

const W = 200;
const H = 130;

export default function Minimap() {
  const { controller, ui } = useApp();
  const { elements } = useBoard();
  const camera = useUI("camera");
  const dark = useUI("dark");
  const ref = useRef<HTMLCanvasElement>(null);
  const map = useRef({ scale: 1, x: 0, y: 0 });
  const dragging = useRef(false);

  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const theme = THEMES[dark ? "dark" : "light"];
    const view: Bounds = controller.viewBounds();
    const content = boundsOfElements(elements);
    // while dragging, keep the mapping still or the map chases the cursor
    if (!dragging.current) {
      const all = unionBounds(content ? [content, view] : [view])!;
      const scale = Math.min(W / all.w, H / all.h) * 0.92;
      map.current = { scale, x: (W - all.w * scale) / 2 - all.x * scale, y: (H - all.h * scale) / 2 - all.y * scale };
    }
    const { scale, x, y } = map.current;
    ctx.setTransform(2, 0, 0, 2, 0, 0);
    ctx.clearRect(0, 0, W, H);
    for (const e of elements) {
      const b = aabb(e);
      ctx.fillStyle = e.type === "frame" ? theme.grid : e.fill !== "none" ? e.fill : paintColor(e.stroke, theme);
      ctx.globalAlpha = e.type === "frame" ? 0.45 : e.fill === "none" ? 0.3 : 0.9;
      ctx.fillRect(b.x * scale + x, b.y * scale + y, Math.max(2, b.w * scale), Math.max(2, b.h * scale));
    }
    ctx.globalAlpha = 1;
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(view.x * scale + x, view.y * scale + y, view.w * scale, view.h * scale);
  }, [elements, camera, dark, controller]);

  const jump = (e: PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const { scale, x, y } = map.current;
    const world = { x: (e.clientX - rect.left - x) / scale, y: (e.clientY - rect.top - y) / scale };
    const { w, h } = controller.size();
    const { zoom } = ui.get().camera;
    ui.set({ camera: { zoom, x: w / 2 - world.x * zoom, y: h / 2 - world.y * zoom } });
  };

  return (
    <canvas
      ref={ref}
      className="island minimap"
      width={W * 2}
      height={H * 2}
      style={{ width: W, height: H }}
      aria-label="Minimap"
      onPointerDown={(e) => {
        dragging.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        jump(e);
      }}
      onPointerMove={(e) => dragging.current && jump(e)}
      onPointerUp={() => (dragging.current = false)}
    />
  );
}
