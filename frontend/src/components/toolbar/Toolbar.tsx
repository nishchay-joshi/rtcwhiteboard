import type { Tool } from "../../features/board/types";

type ToolbarItem = {
  id: Tool;
  label: string;
  key: string;
};

type ToolbarProps = {
  tool: Tool;
  onTool: (tool: Tool) => void;
};

const tools: ToolbarItem[] = [
  { id: "select", label: "Select", key: "V" },
  { id: "hand", label: "Hand", key: "H" },
  { id: "pen", label: "Pen", key: "P" },
  { id: "eraser", label: "Eraser", key: "E" },
  { id: "rectangle", label: "Rectangle", key: "R" },
  { id: "ellipse", label: "Ellipse", key: "O" },
  { id: "line", label: "Line", key: "L" },
  { id: "arrow", label: "Arrow", key: "A" },
  { id: "diamond", label: "Diamond", key: "D" },
  { id: "triangle", label: "Triangle", key: "T" },
  { id: "text", label: "Text", key: "X" },
  { id: "sticky", label: "Sticky", key: "N" },
];

export default function Toolbar({ tool, onTool }: ToolbarProps) {
  return (
    <aside className="toolbar" aria-label="Drawing tools">
      {tools.map((item) => (
        <button
          key={item.id}
          type="button"
          title={`${item.label} (${item.key})`}
          className={tool === item.id ? "active" : ""}
          aria-pressed={tool === item.id}
          onClick={() => onTool(item.id)}
        >
          <span>{item.label}</span>
          <kbd>{item.key}</kbd>
        </button>
      ))}
    </aside>
  );
}
