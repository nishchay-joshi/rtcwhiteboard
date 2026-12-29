import type { Handle, Point, WhiteboardObject } from "./types";

export type Bounds = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export function boundsOf(object: WhiteboardObject): Bounds {
  if (object.type !== "stroke") {
    return {
      x: object.x,
      y: object.y,
      width: object.width,
      height: object.height,
    };
  }

  if (object.points.length === 0) {
    return { x: object.x, y: object.y, width: 0, height: 0 };
  }

  const xs = object.points.map((point) => point.x);
  const ys = object.points.map((point) => point.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const maxY = Math.max(...ys);

  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

export function contains(bounds: Bounds, point: Point, padding = 5): boolean {
  return (
    point.x >= bounds.x - padding &&
    point.x <= bounds.x + bounds.width + padding &&
    point.y >= bounds.y - padding &&
    point.y <= bounds.y + bounds.height + padding
  );
}

export function handlesOf(bounds: Bounds): Record<Handle, Point> {
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  const right = bounds.x + bounds.width;
  const bottom = bounds.y + bounds.height;

  return {
    nw: { x: bounds.x, y: bounds.y },
    n: { x: centerX, y: bounds.y },
    ne: { x: right, y: bounds.y },
    e: { x: right, y: centerY },
    se: { x: right, y: bottom },
    s: { x: centerX, y: bottom },
    sw: { x: bounds.x, y: bottom },
    w: { x: bounds.x, y: centerY },
    rotate: { x: centerX, y: bounds.y - 28 },
  };
}

export function hitHandle(bounds: Bounds, point: Point, zoom: number): Handle | null {
  const handles = handlesOf(bounds);
  const hitRadius = 8 / Math.max(zoom, 0.01);

  for (const handle of Object.keys(handles) as Handle[]) {
    const position = handles[handle];

    if (Math.hypot(position.x - point.x, position.y - point.y) <= hitRadius) {
      return handle;
    }
  }

  return null;
}

export function moveObject(
  object: WhiteboardObject,
  deltaX: number,
  deltaY: number
): WhiteboardObject {
  if (object.type === "stroke") {
    return {
      ...object,
      x: object.x + deltaX,
      y: object.y + deltaY,
      points: object.points.map((point) => ({
        x: point.x + deltaX,
        y: point.y + deltaY,
      })),
    };
  }

  return {
    ...object,
    x: object.x + deltaX,
    y: object.y + deltaY,
  };
}

export function resizeObject(
  object: WhiteboardObject,
  handle: Handle,
  point: Point
): WhiteboardObject {
  if (handle === "rotate") {
    return object;
  }

  if (object.type === "stroke") {
    const bounds = boundsOf(object);
    const movingWest = handle.includes("w");
    const movingNorth = handle.includes("n");
    const scaleX = bounds.width
      ? Math.max(
          0.05,
          (movingWest ? bounds.x + bounds.width - point.x : point.x - bounds.x) /
            bounds.width
        )
      : 1;
    const scaleY = bounds.height
      ? Math.max(
          0.05,
          (movingNorth ? bounds.y + bounds.height - point.y : point.y - bounds.y) /
            bounds.height
        )
      : 1;

    return {
      ...object,
      points: object.points.map((item) => ({
        x: bounds.x + (item.x - bounds.x) * scaleX,
        y: bounds.y + (item.y - bounds.y) * scaleY,
      })),
    };
  }

  let { x, y, width, height } = object;
  const minimumSize = 12;

  if (handle.includes("w")) {
    width = Math.max(minimumSize, x + width - point.x);
    x = point.x;
  }

  if (handle.includes("e")) {
    width = Math.max(minimumSize, point.x - x);
  }

  if (handle.includes("n")) {
    height = Math.max(minimumSize, y + height - point.y);
    y = point.y;
  }

  if (handle.includes("s")) {
    height = Math.max(minimumSize, point.y - y);
  }

  return { ...object, x, y, width, height };
}

function distanceToSegment(point: Point, start: Point, end: Point): number {
  const deltaX = end.x - start.x;
  const deltaY = end.y - start.y;
  const lengthSquared = deltaX * deltaX + deltaY * deltaY;
  const t = lengthSquared
    ? Math.max(
        0,
        Math.min(
          1,
          ((point.x - start.x) * deltaX + (point.y - start.y) * deltaY) /
            lengthSquared
        )
      )
    : 0;

  return Math.hypot(
    point.x - (start.x + t * deltaX),
    point.y - (start.y + t * deltaY)
  );
}

export function hitObject(object: WhiteboardObject, point: Point): boolean {
  if (object.type === "stroke") {
    for (let index = 1; index < object.points.length; index += 1) {
      const distance = distanceToSegment(
        point,
        object.points[index - 1],
        object.points[index]
      );

      if (distance < Math.max(8, object.lineWidth + 4)) {
        return true;
      }
    }

    return object.points.length === 1 &&
      Math.hypot(
        point.x - object.points[0].x,
        point.y - object.points[0].y
      ) < Math.max(8, object.lineWidth + 4);
  }

  if (object.type === "line" || object.type === "arrow") {
    return (
      distanceToSegment(
        point,
        { x: object.x, y: object.y },
        { x: object.x + object.width, y: object.y + object.height }
      ) < 10
    );
  }

  return contains(boundsOf(object), point, 0);
}
