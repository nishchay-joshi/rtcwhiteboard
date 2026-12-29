import type { BoardState, WhiteboardObject } from "../../features/board/types";

type PropertiesPanelProps = {
  state: BoardState;
  update: (patch: Partial<BoardState>) => void;
  commit: (objects: WhiteboardObject[]) => void;
};

export default function PropertiesPanel({
  state,
  update,
  commit,
}: PropertiesPanelProps) {
  const selectedObject = state.objects.find((object) =>
    state.selectedIds.includes(object.id)
  );

  const updateSelectedObject = (patch: Partial<WhiteboardObject>) => {
    if (!selectedObject) {
      return;
    }

    commit(
      state.objects.map((object) =>
        object.id === selectedObject.id
          ? ({ ...object, ...patch } as WhiteboardObject)
          : object
      )
    );
  };

  return (
    <aside className="properties">
      <h3>Properties</h3>

      {selectedObject ? (
        <>
          <label>
            Stroke
            <input
              type="color"
              value={"color" in selectedObject ? selectedObject.color : state.color}
              onChange={(event) =>
                updateSelectedObject({ color: event.target.value } as Partial<WhiteboardObject>)
              }
            />
          </label>

          {"fill" in selectedObject && (
            <label>
              Fill
              <input
                type="color"
                value={
                  selectedObject.fill === "transparent"
                    ? "#ffffff"
                    : selectedObject.fill
                }
                onChange={(event) =>
                  updateSelectedObject({ fill: event.target.value } as Partial<WhiteboardObject>)
                }
              />
            </label>
          )}

          <label>
            Opacity
            <input
              type="range"
              min="0.1"
              max="1"
              step="0.05"
              value={selectedObject.opacity}
              onChange={(event) =>
                updateSelectedObject({ opacity: Number(event.target.value) })
              }
            />
          </label>

          <label>
            Rotation
            <input
              type="number"
              value={selectedObject.rotation}
              onChange={(event) =>
                updateSelectedObject({ rotation: Number(event.target.value) })
              }
            />
          </label>

          <label>
            Lock
            <input
              type="checkbox"
              checked={selectedObject.locked}
              onChange={(event) =>
                updateSelectedObject({ locked: event.target.checked })
              }
            />
          </label>

          {(selectedObject.type === "text" || selectedObject.type === "sticky") && (
            <label>
              Content
              <textarea
                value={selectedObject.text}
                onChange={(event) =>
                  updateSelectedObject({ text: event.target.value } as Partial<WhiteboardObject>)
                }
              />
            </label>
          )}
        </>
      ) : (
        <p>Select an object to edit its properties.</p>
      )}

      <h3>Canvas</h3>

      <label>
        Grid
        <input
          type="checkbox"
          checked={state.grid}
          onChange={(event) => update({ grid: event.target.checked })}
        />
      </label>

      <label>
        Snap to grid
        <input
          type="checkbox"
          checked={state.snap}
          onChange={(event) => update({ snap: event.target.checked })}
        />
      </label>

      <label>
        Stroke width
        <input
          type="range"
          min="1"
          max="16"
          value={state.lineWidth}
          onChange={(event) => update({ lineWidth: Number(event.target.value) })}
        />
      </label>

      <label>
        Font size
        <input
          type="number"
          min="10"
          max="96"
          value={state.fontSize}
          onChange={(event) => update({ fontSize: Number(event.target.value) })}
        />
      </label>
    </aside>
  );
}
