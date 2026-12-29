import { useEffect, useRef } from "react";
import type { PointerEvent, WheelEvent } from "react";
import type {
  BoardState,
  Handle,
  Point,
  Shape,
  Stroke,
  TextObject,
  Tool,
  WhiteboardObject,
} from "../board/types";
import { createId } from "../board/types";
import {
  boundsOf,
  hitHandle,
  hitObject,
  moveObject,
  resizeObject,
} from "../board/geometry";
import { renderBoard } from "../board/render";

type DragMode = "pan" | "draw" | "move" | "resize" | "rotate" | "select";

type DragState = {
  start: Point;
  last: Point;
  mode: DragMode;
  ids: string[];
  handle?: Handle;
  draft?: WhiteboardObject;
  origin?: WhiteboardObject[];
};

const snapToGrid = (value: number, enabled: boolean): number =>
  enabled ? Math.round(value / 24) * 24 : value;

export function useCanvas(
  state: BoardState,
  update: (patch: Partial<BoardState>) => void,
  commit: (objects: WhiteboardObject[]) => void
) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const imagesRef = useRef(new Map<string, HTMLImageElement>());
  const transientObjectsRef = useRef<WhiteboardObject[] | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const spacePressedRef = useRef(false);
  const stateRef = useRef(state);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    const canvas = canvasRef.current;

    if (!canvas) {
      return;
    }

    const draw = () => {
      const rect = canvas.getBoundingClientRect();
      const pixelRatio = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.round(rect.width * pixelRatio));
      const height = Math.max(1, Math.round(rect.height * pixelRatio));

      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }

      const context = canvas.getContext("2d");

      if (context) {
        renderBoard(context, state, imagesRef.current);
      }
    };

    draw();

    const observer = new ResizeObserver(draw);
    observer.observe(canvas);

    return () => observer.disconnect();
  }, [state]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.code === "Space") {
        spacePressedRef.current = true;
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") {
        spacePressedRef.current = false;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, []);

  const getWorldPoint = (event: PointerEvent<HTMLCanvasElement>): Point => {
    const rect = event.currentTarget.getBoundingClientRect();

    return {
      x: (event.clientX - rect.left - state.viewport.x) / state.viewport.zoom,
      y: (event.clientY - rect.top - state.viewport.y) / state.viewport.zoom,
    };
  };

  const renderObjects = (objects: WhiteboardObject[]) => {
    const context = canvasRef.current?.getContext("2d");

    if (context) {
      renderBoard(context, { ...state, objects }, imagesRef.current);
    }
  };

  const setTransientObjects = (objects: WhiteboardObject[]) => {
    transientObjectsRef.current = objects;
    renderObjects(objects);
  };

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId);

    const point = getWorldPoint(event);
    const tool: Tool =
      spacePressedRef.current || event.button === 1 ? "hand" : state.tool;
    const selectedObjects = state.objects.filter((object) =>
      state.selectedIds.includes(object.id)
    );

    if (tool === "hand") {
      dragRef.current = {
        start: { x: event.clientX, y: event.clientY },
        last: { x: event.clientX, y: event.clientY },
        mode: "pan",
        ids: [],
      };
      return;
    }

    if (tool === "select") {
      if (selectedObjects.length === 1) {
        const handle = hitHandle(
          boundsOf(selectedObjects[0]),
          point,
          state.viewport.zoom
        );

        if (handle) {
          dragRef.current = {
            start: point,
            last: point,
            mode: handle === "rotate" ? "rotate" : "resize",
            handle,
            ids: [selectedObjects[0].id],
            origin: state.objects,
          };
          return;
        }
      }

      const hit = [...state.objects]
        .reverse()
        .find((object) => hitObject(object, point));

      if (!hit) {
        update({ selectedIds: [] });
        dragRef.current = {
          start: point,
          last: point,
          mode: "select",
          ids: [],
        };
        return;
      }

      const nextSelection = event.shiftKey
        ? state.selectedIds.includes(hit.id)
          ? state.selectedIds.filter((id) => id !== hit.id)
          : [...state.selectedIds, hit.id]
        : state.selectedIds.includes(hit.id)
          ? state.selectedIds
          : [hit.id];

      update({ selectedIds: nextSelection });
      dragRef.current = {
        start: point,
        last: point,
        mode: "move",
        ids: nextSelection.filter(
          (id) => !state.objects.find((object) => object.id === id)?.locked
        ),
        origin: state.objects,
      };
      return;
    }

    if (tool === "eraser") {
      const hit = [...state.objects]
        .reverse()
        .find((object) => hitObject(object, point));

      if (hit) {
        commit(state.objects.filter((object) => object.id !== hit.id));
      }
      return;
    }

    if (tool === "text" || tool === "sticky") {
      const text = window.prompt(tool === "sticky" ? "Sticky note text" : "Text");

      if (!text) {
        return;
      }

      const object: TextObject = {
        id: createId(),
        type: tool,
        x: snapToGrid(point.x, state.snap),
        y: snapToGrid(point.y, state.snap),
        width: tool === "sticky" ? 220 : Math.max(120, text.length * 13),
        height: tool === "sticky" ? 150 : 48,
        text,
        color: state.color,
        fill: tool === "sticky" ? "#fff2a8" : "transparent",
        fontSize: state.fontSize,
        fontFamily: "Inter, sans-serif",
        rotation: 0,
        locked: false,
        opacity: 1,
      };

      commit([...state.objects, object]);
      update({ selectedIds: [object.id], tool: "select" });
      return;
    }

    const base = {
      id: createId(),
      x: snapToGrid(point.x, state.snap),
      y: snapToGrid(point.y, state.snap),
      width: 0,
      height: 0,
      rotation: 0,
      locked: false,
      opacity: 1,
    };

    let draft: WhiteboardObject;

    if (tool === "pen") {
      const stroke: Stroke = {
        ...base,
        type: "stroke",
        points: [point],
        color: state.color,
        lineWidth: state.lineWidth,
      };
      draft = stroke;
    } else {
      const shape: Shape = {
        ...base,
        type: tool as Shape["type"],
        color: state.color,
        fill: state.fill,
        lineWidth: state.lineWidth,
      };
      draft = shape;
    }

    dragRef.current = {
      start: point,
      last: point,
      mode: "draw",
      ids: [],
      draft,
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;

    if (!drag) {
      return;
    }

    const point = getWorldPoint(event);

    if (drag.mode === "pan") {
      update({
        viewport: {
          ...state.viewport,
          x: state.viewport.x + event.clientX - drag.last.x,
          y: state.viewport.y + event.clientY - drag.last.y,
        },
      });
      drag.last = { x: event.clientX, y: event.clientY };
      return;
    }

    if (drag.mode === "draw" && drag.draft) {
      if (drag.draft.type === "stroke") {
        drag.draft = {
          ...drag.draft,
          points: [...drag.draft.points, point],
        };
      } else {
        drag.draft = {
          ...drag.draft,
          width: point.x - drag.start.x,
          height: point.y - drag.start.y,
        };
      }

      renderObjects([...state.objects, drag.draft]);
      return;
    }

    const originalObjects = drag.origin ?? state.objects;
    const deltaX = point.x - drag.start.x;
    const deltaY = point.y - drag.start.y;

    if (drag.mode === "move") {
      const movedObjects = originalObjects.map((object) =>
        drag.ids.includes(object.id)
          ? moveObject(object, deltaX, deltaY)
          : object
      );
      setTransientObjects(movedObjects);
      return;
    }

    if (drag.mode === "resize" && drag.handle) {
      const resizedObjects = originalObjects.map((object) =>
        drag.ids.includes(object.id)
          ? resizeObject(object, drag.handle!, point)
          : object
      );
      setTransientObjects(resizedObjects);
      return;
    }

    if (drag.mode === "rotate") {
      const selected = originalObjects.find((object) =>
        drag.ids.includes(object.id)
      );

      if (!selected) {
        return;
      }

      const bounds = boundsOf(selected);
      const angle = Math.atan2(
        point.y - (bounds.y + bounds.height / 2),
        point.x - (bounds.x + bounds.width / 2)
      );
      const rotation = (angle * 180) / Math.PI + 90;
      const rotatedObjects = originalObjects.map((object) =>
        object.id === selected.id ? { ...object, rotation } : object
      );

      setTransientObjects(rotatedObjects);
    }
  };

  const onPointerUp = () => {
    const drag = dragRef.current;

    if (!drag) {
      return;
    }

    if (drag.mode === "draw" && drag.draft) {
      let object = drag.draft;

      if (object.type !== "stroke") {
        const x = Math.min(object.x, object.x + object.width);
        const y = Math.min(object.y, object.y + object.height);
        object = {
          ...object,
          x,
          y,
          width: Math.max(2, Math.abs(object.width)),
          height: Math.max(2, Math.abs(object.height)),
        };
      }

      commit([...state.objects, object]);
      update({ selectedIds: [object.id], tool: "select" });
    } else if (transientObjectsRef.current) {
      commit(transientObjectsRef.current);
    }

    transientObjectsRef.current = null;
    dragRef.current = null;
  };

  const onWheel = (event: WheelEvent<HTMLCanvasElement>) => {
    if (event.ctrlKey || event.metaKey) {
      event.preventDefault();

      const rect = event.currentTarget.getBoundingClientRect();
      const mouseX = event.clientX - rect.left;
      const mouseY = event.clientY - rect.top;
      const nextZoom = Math.min(
        3,
        Math.max(
          0.2,
          state.viewport.zoom * (event.deltaY < 0 ? 1.1 : 0.9)
        )
      );
      const ratio = nextZoom / state.viewport.zoom;

      update({
        viewport: {
          zoom: nextZoom,
          x: mouseX - (mouseX - state.viewport.x) * ratio,
          y: mouseY - (mouseY - state.viewport.y) * ratio,
        },
      });
      return;
    }

    update({
      viewport: {
        ...state.viewport,
        x: state.viewport.x - event.deltaX,
        y: state.viewport.y - event.deltaY,
      },
    });
  };

  const addImage = (file: File) => {
    const source = URL.createObjectURL(file);
    const image = new Image();
    const id = createId();
    const object: WhiteboardObject = {
      id,
      type: "image",
      x: 120,
      y: 120,
      width: 320,
      height: 220,
      src: source,
      name: file.name,
      rotation: 0,
      locked: false,
      opacity: 1,
    };

    imagesRef.current.set(id, image);
    image.onload = () => {
      const ratio = image.naturalHeight / image.naturalWidth;
      const width = Math.min(500, image.naturalWidth);
      const height = width * ratio;
      const nextObject = { ...object, width, height };
      const currentObjects = stateRef.current.objects;

      commit([...currentObjects, nextObject]);
      update({ selectedIds: [id] });
    };
    image.onerror = () => {
      imagesRef.current.delete(id);
      URL.revokeObjectURL(source);
    };
    image.src = source;
  };

  return {
    canvasRef,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onWheel,
    addImage,
  };
}
