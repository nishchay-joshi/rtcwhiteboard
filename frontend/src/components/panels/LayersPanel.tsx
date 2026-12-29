import type { WhiteboardObject } from "../../features/board/types";

type LayersPanelProps = {
  objects: WhiteboardObject[];
  selected: string[];
  onSelect: (id: string) => void;
  onMove: (id: string, direction: number) => void;
  onDelete: (id: string) => void;
};

export default function LayersPanel({
  objects,
  selected,
  onSelect,
  onMove,
  onDelete,
}: LayersPanelProps) {
  return (
    <aside className="layers">
      <h3>
        Layers <small>{objects.length}</small>
      </h3>

      {[...objects].reverse().map((object) => (
        <div
          className={`layer ${selected.includes(object.id) ? "selected" : ""}`}
          key={object.id}
          onClick={() => onSelect(object.id)}
        >
          <span>{object.type}</span>
          <div>
            <button
              type="button"
              aria-label={`Move ${object.type} up`}
              onClick={(event) => {
                event.stopPropagation();
                onMove(object.id, 1);
              }}
            >
              ↑
            </button>
            <button
              type="button"
              aria-label={`Move ${object.type} down`}
              onClick={(event) => {
                event.stopPropagation();
                onMove(object.id, -1);
              }}
            >
              ↓
            </button>
            <button
              type="button"
              aria-label={`Delete ${object.type}`}
              onClick={(event) => {
                event.stopPropagation();
                onDelete(object.id);
              }}
            >
              ×
            </button>
          </div>
        </div>
      ))}
    </aside>
  );
}
