import { useCallback, useRef, useState } from "react";
import type { BoardState, WhiteboardObject } from "./types";
import { History } from "./history";

const initialState: BoardState = {
  objects: [],
  selectedIds: [],
  tool: "select",
  viewport: { x: 0, y: 0, zoom: 1 },
  grid: true,
  snap: false,
  color: "#202124",
  fill: "#ffffff",
  lineWidth: 2,
  fontSize: 22,
};

export function useBoard() {
  const [state, setState] = useState<BoardState>(initialState);
  const history = useRef(new History());

  const commit = useCallback(
    (objects: WhiteboardObject[]) => {
      history.current.push(state.objects);
      setState((current) => ({ ...current, objects }));
    },
    [state.objects]
  );

  const update = useCallback((patch: Partial<BoardState>) => {
    setState((current) => ({ ...current, ...patch }));
  }, []);

  const undo = useCallback(() => {
    const objects = history.current.undo(state.objects);

    if (objects) {
      setState((current) => ({ ...current, objects, selectedIds: [] }));
    }
  }, [state.objects]);

  const redo = useCallback(() => {
    const objects = history.current.redo(state.objects);

    if (objects) {
      setState((current) => ({ ...current, objects, selectedIds: [] }));
    }
  }, [state.objects]);

  return { state, setState, update, commit, undo, redo };
}
