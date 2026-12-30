import { useEffect } from "react";
import type { App } from "./context";
import { hasLabel, isLinear } from "../core/elements";
import { chordOf, COMMANDS, patchSelection, slides } from "./commands";
import { copySelection, insertImages, pasteText } from "./io";

const typing = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

const ARROWS: Record<string, [number, number]> = { arrowleft: [-1, 0], arrowright: [1, 0], arrowup: [0, -1], arrowdown: [0, 1] };

/** Menus and dialogs have keys of their own. */
const inDialog = (t: EventTarget | null) => t instanceof HTMLElement && !!t.closest(".menu, .popover, [role=dialog]");

const isFocusedButton = (t: EventTarget | null) =>
  t instanceof HTMLElement && ["BUTTON", "A"].includes(t.tagName) && t.matches(":focus-visible");

export function useShortcuts(app: App) {
  useEffect(() => {
    const { store, ui, controller } = app;
    let pointer: { x: number; y: number } | null = null;

    const onKeyDown = (e: KeyboardEvent) => {
      const state = ui.get();
      if (typing(e.target) || state.palette) return;
      const key = e.key.toLowerCase();

      if (state.presenting !== null) {
        const count = slides(app).length;
        if (["arrowright", "arrowdown", "pagedown", " ", "enter"].includes(key)) {
          e.preventDefault();
          ui.set({ presenting: Math.min(count - 1, state.presenting + 1) });
        } else if (["arrowleft", "arrowup", "pageup", "backspace"].includes(key)) {
          e.preventDefault();
          ui.set({ presenting: Math.max(0, state.presenting - 1) });
        } else if (key === "escape") ui.set({ presenting: null, tool: "select" });
        return;
      }

      if ((state.help || state.menu || inDialog(e.target)) && key !== "escape") return;
      if ((e.code === "Space" || key === "enter") && isFocusedButton(e.target)) return;

      if (e.code === "Space") {
        e.preventDefault();
        controller.spaceDown = true;
        return;
      }
      if (key === "escape") {
        if (controller.busy) controller.abort();
        else if (state.help || state.menu) ui.set({ help: false, menu: null });
        else {
          store.select([]);
          ui.set({ tool: "select" });
        }
        return;
      }
      // never mutate the board underneath an in-flight drag
      if (controller.busy) return;

      const { elements, selection } = store.getSnapshot();
      const arrow = ARROWS[key];
      if (arrow && selection.length) {
        e.preventDefault();
        if (e.ctrlKey || e.metaKey) controller.addConnected(...arrow);
        else {
          const step = e.shiftKey ? 10 : 1;
          patchSelection(app, (el) => ({ ...el, x: el.x + arrow[0] * step, y: el.y + arrow[1] * step }), "nudge");
        }
        return;
      }
      if (key === "tab" && selection.length === 1) {
        if (controller.addConnected(1, 0)) e.preventDefault();
        return;
      }
      if (key === "enter" && !e.ctrlKey && !e.metaKey && selection.length === 1) {
        const el = elements.find((x) => x.id === selection[0])!;
        if (hasLabel(el) && !el.locked && !isLinear(el)) {
          e.preventDefault();
          ui.set({ editing: { id: el.id, isNew: false } });
          return;
        }
      }

      const chord = chordOf(e);
      const command = COMMANDS.find((c) => c.keys?.includes(chord));
      if (command) {
        e.preventDefault();
        command.run(app);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") controller.spaceDown = false;
    };
    const onBlur = () => (controller.spaceDown = false);

    const onCopy = (e: ClipboardEvent) => {
      if (typing(e.target) || window.getSelection()?.toString()) return;
      const data = copySelection(app);
      if (!data) return;
      e.preventDefault();
      e.clipboardData?.setData("text/plain", data);
      if (e.type === "cut") COMMANDS.find((c) => c.id === "delete")!.run(app);
    };

    const onPaste = (e: ClipboardEvent) => {
      if (typing(e.target) || ui.get().palette || ui.get().presenting !== null) return;
      e.preventDefault();
      const at = pointer ? controller.toWorldPoint(pointer) : undefined;
      const files = [...(e.clipboardData?.files ?? [])];
      if (files.some((f) => f.type.startsWith("image/"))) void insertImages(app, files, at);
      else pasteText(app, e.clipboardData?.getData("text/plain") ?? "", at);
    };

    // paste lands under the cursor, but only while it is over the board itself
    const onMove = (e: PointerEvent) => {
      pointer = (e.target as HTMLElement).tagName === "CANVAS" ? { x: e.clientX, y: e.clientY } : null;
    };

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    window.addEventListener("copy", onCopy);
    window.addEventListener("cut", onCopy);
    window.addEventListener("paste", onPaste);
    window.addEventListener("pointermove", onMove);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("copy", onCopy);
      window.removeEventListener("cut", onCopy);
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("pointermove", onMove);
    };
  }, [app]);
}
