import type { ReactNode } from "react";
import { useApp, useBoard, useUI } from "../app/context";
import type { ArrowHead, Element, FontKey, Style } from "../core/types";
import { isFreehand, isLinear, isShape, STICKY_COLORS } from "../core/elements";
import { fitText } from "../canvas/text";
import { COMMANDS, patchSelection, runCommand } from "../app/commands";
import Icon from "./Icon";

const STROKES = ["ink", "#e03131", "#e8590c", "#f08c00", "#2f9e44", "#0c8599", "#1971c2", "#9c36b5"];
const FILLS = ["none", "#ffc9c9", "#ffd8a8", "#ffec99", "#b2f2bb", "#99e9f2", "#a5d8ff", "#eebefa"];
const DRAWING = new Set(["draw", "magic", "highlight", "rectangle", "ellipse", "diamond", "triangle", "star", "hexagon", "line", "arrow", "text", "sticky"]);

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="row">
      <span className="row-label">{label}</span>
      <div className="row-body">{children}</div>
    </div>
  );
}

function Choices<T extends string | number | boolean>({ value, options, onPick }: {
  value: T;
  options: [T, string][];
  onPick: (v: T) => void;
}) {
  return (
    <>
      {options.map(([v, label]) => (
        <button key={String(v)} className={`chip ${value === v ? "active" : ""}`} aria-pressed={value === v} onClick={() => onPick(v)}>{label}</button>
      ))}
    </>
  );
}

function Swatches({ value, options, onPick, label }: { value: string; options: string[]; onPick: (c: string) => void; label: string }) {
  return (
    <>
      {options.map((c) => (
        <button
          key={c}
          className={`swatch ${value === c ? "active" : ""} ${c === "none" ? "none" : ""} ${c === "ink" ? "ink" : ""}`}
          style={c === "ink" || c === "none" ? undefined : { background: c }}
          aria-label={`${label} ${c}`}
          onClick={() => onPick(c)}
        />
      ))}
      <input type="color" aria-label={`Custom ${label}`} value={/^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"} onChange={(e) => onPick(e.target.value)} />
    </>
  );
}

export default function StylePanel() {
  const app = useApp();
  const { elements, selection } = useBoard();
  const tool = useUI("tool");
  const style = useUI("style");
  const stickyColor = useUI("stickyColor");
  const selected = elements.filter((e) => selection.includes(e.id));
  if (!selected.length && !DRAWING.has(tool)) return null;

  const first: Partial<Element> & Style = selected[0] ? { ...style, ...selected[0] } as Element & Style : style;
  const any = (test: (e: Element) => boolean, fallback: boolean) => (selected.length ? selected.some(test) : fallback);
  const stickyOnly = selected.length ? selected.every((e) => e.type === "sticky") : tool === "sticky";
  const linear = any(isLinear, tool === "line" || tool === "arrow");
  const fillable = any((e) => isShape(e.type) || e.type === "frame", isShape(tool as Element["type"]));
  const stroked = any((e) => isShape(e.type) || isLinear(e) || isFreehand(e), !["text", "sticky"].includes(tool));
  const texty = any((e) => !!e.text || e.type === "text" || e.type === "sticky", tool === "text" || tool === "sticky");

  const set = <K extends keyof Style>(key: K, value: Style[K]) => {
    app.ui.set({ style: { ...app.ui.get().style, [key]: value } });
    patchSelection(
      app,
      (e) => {
        // a sticky's colour is its paper: ink stays dark unless picked explicitly
        const next = { ...e, [key]: value } as Element;
        return next.type === "text" ? fitText(next) : next;
      },
      `style-${key}`,
    );
  };

  const setPaper = (color: string) => {
    app.ui.set({ stickyColor: color });
    patchSelection(app, (e) => (e.type === "sticky" ? { ...e, fill: color } : e), "paper");
  };

  return (
    <aside className="island style-panel" aria-label="Style">
      {stickyOnly ? (
        <Row label="Paper"><Swatches label="paper" value={selected[0]?.fill ?? stickyColor} options={STICKY_COLORS} onPick={setPaper} /></Row>
      ) : (
        <Row label="Stroke"><Swatches label="stroke" value={first.stroke} options={STROKES} onPick={(c) => set("stroke", c)} /></Row>
      )}
      {fillable && <Row label="Fill"><Swatches label="fill" value={first.fill} options={FILLS} onPick={(c) => set("fill", c)} /></Row>}
      {stroked && !stickyOnly && (
        <>
          <Row label="Width"><Choices value={first.strokeWidth} options={[[1, "XS"], [2, "S"], [4, "M"], [7, "L"], [12, "XL"]]} onPick={(v) => set("strokeWidth", v)} /></Row>
          <Row label="Line"><Choices value={first.dash} options={[["solid", "───"], ["dashed", "- - -"], ["dotted", "····"]]} onPick={(v) => set("dash", v)} /></Row>
          <Row label="Style"><Choices value={first.sketch} options={[[false, "Clean"], [true, "Sketchy"]]} onPick={(v) => set("sketch", v)} /></Row>
        </>
      )}
      {any((e) => e.type === "rectangle", tool === "rectangle") && (
        <Row label="Corners"><Choices value={first.round} options={[[false, "Sharp"], [true, "Round"]]} onPick={(v) => set("round", v)} /></Row>
      )}
      {linear && (
        <>
          {(["startHead", "endHead"] as const).map((key) => (
            <Row key={key} label={key === "startHead" ? "Start" : "End"}>
              <Choices<ArrowHead> value={first[key] ?? "none"} options={[["none", "—"], ["arrow", "→"], ["triangle", "▶"], ["dot", "●"]]} onPick={(v) => set(key, v)} />
            </Row>
          ))}
        </>
      )}
      {texty && (
        <>
          <Row label="Font"><Choices<FontKey> value={first.font} options={[["sans", "Sans"], ["hand", "Hand"], ["serif", "Serif"], ["mono", "Mono"]]} onPick={(v) => set("font", v)} /></Row>
          <Row label="Size"><Choices value={first.fontSize} options={[[14, "S"], [20, "M"], [32, "L"], [52, "XL"]]} onPick={(v) => set("fontSize", v)} /></Row>
          <Row label="Align"><Choices value={first.align} options={[["left", "Left"], ["center", "Mid"], ["right", "Right"]]} onPick={(v) => set("align", v)} /></Row>
        </>
      )}
      <Row label="Opacity">
        <input type="range" aria-label="Opacity" min="0.1" max="1" step="0.05" value={first.opacity} onChange={(e) => set("opacity", Number(e.target.value))} />
      </Row>
      {selected.length > 0 && (
        <>
          <Row label="Layer">
            {(["back", "backward", "forward", "front"] as const).map((id, i) => (
              <button key={id} className="chip" title={COMMANDS.find((c) => c.id === id)!.label} onClick={() => runCommand(app, id)}>{["⤓", "↓", "↑", "⤒"][i]}</button>
            ))}
          </Row>
          {selected.length > 1 && (
            <Row label="Align">
              {(["left", "center", "right", "top", "middle", "bottom"] as const).map((m, i) => (
                <button key={m} className="chip" title={`Align ${m}`} onClick={() => runCommand(app, `align-${m}`)}>{["⇤", "↔", "⇥", "⤒", "↕", "⤓"][i]}</button>
              ))}
              <button className="chip" onClick={() => runCommand(app, "distribute-x")}>Space ↔</button>
              <button className="chip" onClick={() => runCommand(app, "distribute-y")}>Space ↕</button>
              <button className="chip" onClick={() => runCommand(app, "tidy")}>Tidy</button>
            </Row>
          )}
          <Row label="Actions">
            <button className="chip" onClick={() => runCommand(app, "duplicate")}>Duplicate</button>
            {selected.length > 1 && <button className="chip" onClick={() => runCommand(app, selected.every((e) => e.groupId && e.groupId === selected[0].groupId) ? "ungroup" : "group")}>{selected.every((e) => e.groupId && e.groupId === selected[0].groupId) ? "Ungroup" : "Group"}</button>}
            <button className="chip" title="Lock" aria-label="Lock or unlock" onClick={() => runCommand(app, "lock")}><Icon name={selected[0].locked ? "lock" : "unlock"} size={14} /></button>
            <button className="chip danger" title="Delete" aria-label="Delete" onClick={() => runCommand(app, "delete")}><Icon name="trash" size={14} /></button>
          </Row>
        </>
      )}
    </aside>
  );
}
