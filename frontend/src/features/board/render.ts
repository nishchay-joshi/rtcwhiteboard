import type { BoardState, Shape, WhiteboardObject } from "./types";
import { boundsOf, handlesOf } from "./geometry";

export function renderBoard(
  context: CanvasRenderingContext2D,
  state: BoardState,
  images: Map<string, HTMLImageElement>
): void {
  const canvas = context.canvas;
  const rect = canvas.getBoundingClientRect();
  const pixelRatio = rect.width > 0
    ? canvas.width / rect.width
    : window.devicePixelRatio || 1;
  const width = rect.width || canvas.width / pixelRatio;
  const height = rect.height || canvas.height / pixelRatio;
  const { x: offsetX, y: offsetY, zoom } = state.viewport;

  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  context.fillStyle = "#fbfaf7";
  context.fillRect(0, 0, width, height);

  context.save();
  context.translate(offsetX, offsetY);
  context.scale(zoom, zoom);

  if (state.grid) {
    drawGrid(context, width, height, offsetX, offsetY, zoom);
  }

  state.objects.forEach((object) => drawObject(context, object, images));
  drawSelection(context, state.objects, state.selectedIds, zoom);
  context.restore();
}

function drawGrid(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  offsetX: number,
  offsetY: number,
  zoom: number
): void {
  const step = 24;
  const left = -offsetX / zoom;
  const top = -offsetY / zoom;
  const right = left + width / zoom;
  const bottom = top + height / zoom;

  context.beginPath();
  context.strokeStyle = "#e9e7e1";
  context.lineWidth = 0.7 / zoom;

  for (let gridX = Math.floor(left / step) * step; gridX < right; gridX += step) {
    context.moveTo(gridX, top);
    context.lineTo(gridX, bottom);
  }

  for (let gridY = Math.floor(top / step) * step; gridY < bottom; gridY += step) {
    context.moveTo(left, gridY);
    context.lineTo(right, gridY);
  }

  context.stroke();
}

function drawSelection(
  context: CanvasRenderingContext2D,
  objects: WhiteboardObject[],
  selectedIds: string[],
  zoom: number
): void {
  const selected = objects.filter((object) => selectedIds.includes(object.id));

  if (selected.length === 0) {
    return;
  }

  const bounds = selected.map(boundsOf);
  const left = Math.min(...bounds.map((item) => item.x));
  const top = Math.min(...bounds.map((item) => item.y));
  const right = Math.max(...bounds.map((item) => item.x + item.width));
  const bottom = Math.max(...bounds.map((item) => item.y + item.height));

  context.save();
  context.strokeStyle = "#2563eb";
  context.lineWidth = 1.2 / zoom;
  context.setLineDash([5 / zoom, 4 / zoom]);
  context.strokeRect(left, top, right - left, bottom - top);
  context.setLineDash([]);

  if (selected.length === 1) {
    const handles = handlesOf(bounds[0]);

    Object.entries(handles).forEach(([name, point]) => {
      context.beginPath();
      context.arc(
        point.x,
        point.y,
        name === "rotate" ? 5 / zoom : 4 / zoom,
        0,
        Math.PI * 2
      );
      context.fillStyle = "#ffffff";
      context.fill();
      context.stroke();
    });

    context.beginPath();
    context.moveTo(handles.n.x, handles.n.y);
    context.lineTo(handles.rotate.x, handles.rotate.y);
    context.stroke();
  }

  context.restore();
}

export function drawObject(
  context: CanvasRenderingContext2D,
  object: WhiteboardObject,
  images: Map<string, HTMLImageElement>
): void {
  context.save();
  context.globalAlpha = object.opacity;

  const centerX = object.x + object.width / 2;
  const centerY = object.y + object.height / 2;
  context.translate(centerX, centerY);
  context.rotate((object.rotation * Math.PI) / 180);
  context.translate(-centerX, -centerY);

  context.lineWidth = "lineWidth" in object ? object.lineWidth : 1.5;
  context.strokeStyle = "color" in object ? object.color : "#252525";
  context.lineCap = "round";
  context.lineJoin = "round";

  switch (object.type) {
    case "stroke":
      drawStroke(context, object);
      break;
    case "rectangle":
      drawRectangle(context, object);
      break;
    case "ellipse":
      drawEllipse(context, object);
      break;
    case "line":
    case "arrow":
      drawLine(context, object);
      break;
    case "diamond":
    case "triangle":
      drawPolygon(context, object);
      break;
    case "text":
    case "sticky":
      drawText(context, object);
      break;
    case "image":
      drawImage(context, object, images);
      break;
  }

  context.restore();
}

function drawStroke(
  context: CanvasRenderingContext2D,
  object: Extract<WhiteboardObject, { type: "stroke" }>
): void {
  if (object.points.length === 0) {
    return;
  }

  context.beginPath();
  object.points.forEach((point, index) => {
    if (index === 0) {
      context.moveTo(point.x, point.y);
    } else {
      context.lineTo(point.x, point.y);
    }
  });
  context.stroke();
}

function drawRectangle(
  context: CanvasRenderingContext2D,
  object: Shape
): void {
  if (object.fill !== "transparent") {
    context.fillStyle = object.fill;
    context.fillRect(object.x, object.y, object.width, object.height);
  }

  context.strokeRect(object.x, object.y, object.width, object.height);
}

function drawEllipse(
  context: CanvasRenderingContext2D,
  object: Shape
): void {
  context.beginPath();
  context.ellipse(
    object.x + object.width / 2,
    object.y + object.height / 2,
    Math.max(1, Math.abs(object.width / 2)),
    Math.max(1, Math.abs(object.height / 2)),
    0,
    0,
    Math.PI * 2
  );

  if (object.fill !== "transparent") {
    context.fillStyle = object.fill;
    context.fill();
  }

  context.stroke();
}

function drawLine(
  context: CanvasRenderingContext2D,
  object: Shape
): void {
  const endX = object.x + object.width;
  const endY = object.y + object.height;

  context.beginPath();
  context.moveTo(object.x, object.y);
  context.lineTo(endX, endY);
  context.stroke();

  if (object.type === "arrow") {
    const angle = Math.atan2(object.height, object.width);
    const headLength = 14;

    context.beginPath();
    context.moveTo(endX, endY);
    context.lineTo(
      endX - headLength * Math.cos(angle - 0.45),
      endY - headLength * Math.sin(angle - 0.45)
    );
    context.moveTo(endX, endY);
    context.lineTo(
      endX - headLength * Math.cos(angle + 0.45),
      endY - headLength * Math.sin(angle + 0.45)
    );
    context.stroke();
  }
}

function drawPolygon(
  context: CanvasRenderingContext2D,
  object: Shape
): void {
  const centerX = object.x + object.width / 2;
  const right = object.x + object.width;
  const bottom = object.y + object.height;

  context.beginPath();

  if (object.type === "diamond") {
    context.moveTo(centerX, object.y);
    context.lineTo(right, object.y + object.height / 2);
    context.lineTo(centerX, bottom);
    context.lineTo(object.x, object.y + object.height / 2);
  } else {
    context.moveTo(centerX, object.y);
    context.lineTo(right, bottom);
    context.lineTo(object.x, bottom);
  }

  context.closePath();

  if (object.fill !== "transparent") {
    context.fillStyle = object.fill;
    context.fill();
  }

  context.stroke();
}

function drawText(
  context: CanvasRenderingContext2D,
  object: Extract<WhiteboardObject, { type: "text" | "sticky" }>
): void {
  if (object.type === "sticky") {
    context.fillStyle = object.fill;
    context.fillRect(object.x, object.y, object.width, object.height);
  }

  context.fillStyle = object.color;
  context.font = `${object.fontSize}px ${object.fontFamily}`;
  context.textBaseline = "top";

  const inset = object.type === "sticky" ? 12 : 0;
  object.text.split("\n").forEach((line, index) => {
    context.fillText(
      line,
      object.x + inset,
      object.y + inset + index * object.fontSize * 1.35,
      Math.max(10, object.width - inset * 2)
    );
  });
}

function drawImage(
  context: CanvasRenderingContext2D,
  object: Extract<WhiteboardObject, { type: "image" }>,
  images: Map<string, HTMLImageElement>
): void {
  const image = images.get(object.id);

  if (image?.complete && image.naturalWidth > 0) {
    context.drawImage(image, object.x, object.y, object.width, object.height);
    return;
  }

  context.fillStyle = "#eeeeee";
  context.fillRect(object.x, object.y, object.width, object.height);
}
