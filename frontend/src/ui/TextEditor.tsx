import { useEffect, useRef } from "react";
import { useApp, useBoard, useUI } from "../app/context";
import type { Element } from "../core/types";
import { fitText, fontOf, layoutText, LINE_HEIGHT, STICKY_PAD } from "../canvas/text";
import { textColor, THEMES } from "../canvas/render";

export default function TextEditor() {
  const { ui } = useApp();
  const editing = useUI("editing");
  const { elements } = useBoard();
  const element = editing && elements.find((e) => e.id === editing.id);
  useEffect(() => {
    // someone else deleted it while we were typing
    if (editing && !element) ui.set({ editing: null });
  }, [editing, element, ui]);
  return element ? <Editor key={element.id} element={element} isNew={editing!.isNew} /> : null;
}

function Editor({ element, isNew }: { element: Element; isNew: boolean }) {
  const { store, ui, controller } = useApp();
  const camera = useUI("camera");
  const dark = useUI("dark");
  const ref = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    // wait a tick: the click that opened the editor is still being processed
    const timer = window.setTimeout(() => {
      ref.current?.focus();
      if (!isNew) ref.current?.select();
    });
    return () => window.clearTimeout(timer);
  }, [isNew]);

  const write = (text: string) => {
    store.preview((all) =>
      all.some((e) => e.id === element.id)
        ? all.map((e) => (e.id === element.id ? fitText({ ...e, text }) : e))
        : [...all, fitText({ ...element, text })],
    );
  };

  const finish = () => {
    if (!ui.get().editing) return;
    const current = store.getSnapshot().elements.find((e) => e.id === element.id);
    if (current && current.type === "text" && !current.text.trim()) {
      if (isNew) store.cancel();
      else {
        store.preview((all) => all.filter((e) => e.id !== element.id));
        store.commit();
      }
    } else store.commit();
    ui.set({ editing: null });
  };

  // lay out with a placeholder so an empty label still gets a caret in the right place
  const layout = layoutText({ ...element, type: element.type === "frame" ? "text" : element.type, text: element.text || " " })!;
  const isFrame = element.type === "frame";
  const size = isFrame ? 14 : layout.size;
  const height = isFrame ? 20 : Math.max(1, layout.lines.length) * size * LINE_HEIGHT;
  const grows = element.type === "text" && element.autoWidth;
  let width = grows ? element.w + size : layout.width;
  if (element.type === "sticky") width = element.w - STICKY_PAD * 2;
  const x = isFrame ? 0 : layout.x;
  const y = isFrame ? -24 : layout.y;
  const centerX = element.x + element.w / 2;
  const centerY = element.y + element.h / 2;
  const screen = controller.toScreen({ x: centerX, y: centerY });
  const theme = THEMES[dark ? "dark" : "light"];

  return (
    <div
      className="editor-anchor"
      style={{ left: screen.x, top: screen.y, transform: `rotate(${element.rot}rad) scale(${camera.zoom})` }}
    >
      <textarea
        ref={ref}
        aria-label="Edit text"
        value={element.text}
        spellCheck={false}
        maxLength={20_000}
        wrap={grows ? "off" : "soft"}
        onChange={(e) => write(e.target.value)}
        onBlur={finish}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Escape") {
            if (!isNew && element.type !== "text") store.cancel();
            e.currentTarget.blur();
          } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) e.currentTarget.blur();
        }}
        style={{
          left: x - element.w / 2,
          top: y - element.h / 2,
          width,
          height,
          font: isFrame ? "600 14px Inter, system-ui, sans-serif" : fontOf(element, size),
          lineHeight: LINE_HEIGHT,
          textAlign: isFrame ? "left" : layout.align,
          color: isFrame ? theme.muted : textColor(element, theme),
          caretColor: theme.accent,
        }}
      />
    </div>
  );
}
