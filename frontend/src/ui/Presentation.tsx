import { useEffect } from "react";
import { useApp, useBoard, useUI } from "../app/context";
import { slides } from "../app/commands";

export default function Presentation() {
  const app = useApp();
  const { elements } = useBoard();
  const index = useUI("presenting")!;
  const list = slides(app);
  const count = list.length;

  useEffect(() => {
    const slide = slides(app)[index];
    if (!slide) return void app.ui.set({ presenting: null, tool: "select" });
    const go = () => app.controller.fit(slide.box, 32, 8);
    go();
    window.addEventListener("resize", go);
    return () => window.removeEventListener("resize", go);
  }, [app, index, elements]);

  useEffect(
    () => () => {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    },
    [],
  );

  return (
    <div className="island present-bar">
      <button className="chip" disabled={index === 0} onClick={() => app.ui.set({ presenting: index - 1 })}>←</button>
      <span>{list[index]?.e.text || list[index]?.e.name} · {index + 1}/{count}</span>
      <button className="chip" disabled={index >= count - 1} onClick={() => app.ui.set({ presenting: index + 1 })}>→</button>
      <button className="chip" onClick={() => app.ui.set({ presenting: null, tool: "select" })}>Exit (Esc)</button>
    </div>
  );
}
