import { useEffect } from "react";
import type { BoardState, WhiteboardObject } from "../../features/board/types";
import { useCanvas } from "../../features/canvas/useCanvas";

type BoardCanvasProps = {
  state: BoardState;
  update: (patch: Partial<BoardState>) => void;
  commit: (objects: WhiteboardObject[]) => void;
  onReady: (addImage: (file: File) => void) => void;
};

export default function BoardCanvas({
  state,
  update,
  commit,
  onReady,
}: BoardCanvasProps) {
  const {
    canvasRef,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onWheel,
    addImage,
  } = useCanvas(state, update, commit);

  useEffect(() => {
    onReady(addImage);
  }, [addImage, onReady]);

  return (
    <canvas
      ref={canvasRef}
      className={`board-canvas tool-${state.tool}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onWheel={onWheel}
    />
  );
}
