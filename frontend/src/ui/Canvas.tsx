import { useEffect, useRef } from "react";
import { useApp, useUI } from "../app/context";
import { insertImages, openFile } from "../app/io";

export default function Canvas() {
  const app = useApp();
  const { controller } = app;
  const ref = useRef<HTMLCanvasElement>(null);
  const tool = useUI("tool");
  const presenting = useUI("presenting");

  useEffect(() => {
    const canvas = ref.current!;
    const detach = controller.attach(canvas);
    const down = controller.onPointerDown;
    const move = controller.onPointerMove;
    const up = controller.onPointerUp;
    const dbl = controller.onDoubleClick;
    const menu = controller.onContextMenu;
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("pointerleave", controller.onPointerLeave);
    canvas.addEventListener("dblclick", dbl);
    canvas.addEventListener("contextmenu", menu);
    return () => {
      detach();
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("pointerleave", controller.onPointerLeave);
      canvas.removeEventListener("dblclick", dbl);
      canvas.removeEventListener("contextmenu", menu);
    };
  }, [controller]);

  return (
    <canvas
      ref={ref}
      className={`board tool-${presenting !== null ? "laser" : tool}`}
      aria-label="Whiteboard canvas"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const files = [...e.dataTransfer.files];
        const rect = e.currentTarget.getBoundingClientRect();
        const at = controller.toWorldPoint({ x: e.clientX - rect.left, y: e.clientY - rect.top });
        const board = files.find((f) => f.name.endsWith(".json"));
        if (board) void openFile(app, board);
        else void insertImages(app, files, at);
      }}
    />
  );
}
