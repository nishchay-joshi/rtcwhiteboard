import type { WhiteboardObject } from "./types";

const escapeXml = (value: string): string =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");

export function exportJson(objects: WhiteboardObject[]): string {
  return JSON.stringify({ version: 1, objects }, null, 2);
}

export async function importJson(file: File): Promise<WhiteboardObject[]> {
  const parsed: unknown = JSON.parse(await file.text());

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    !("objects" in parsed) ||
    !Array.isArray(parsed.objects)
  ) {
    throw new Error("Invalid whiteboard file: expected an objects array.");
  }

  return parsed.objects as WhiteboardObject[];
}

function objectMarkup(object: WhiteboardObject): string {
  const color = "color" in object ? escapeXml(object.color) : "#252525";
  const opacity = object.opacity;
  const centerX = object.x + object.width / 2;
  const centerY = object.y + object.height / 2;
  const rotation = object.rotation
    ? ` transform="rotate(${object.rotation} ${centerX} ${centerY})"`
    : "";
  const groupStart = `<g opacity="${opacity}"${rotation}>`;
  const groupEnd = "</g>";

  let markup = "";

  switch (object.type) {
    case "stroke": {
      const points = object.points
        .map((point) => `${point.x},${point.y}`)
        .join(" ");
      markup = `<polyline points="${points}" fill="none" stroke="${color}" stroke-width="${object.lineWidth}" stroke-linecap="round" stroke-linejoin="round"/>`;
      break;
    }

    case "rectangle":
      markup = `<rect x="${object.x}" y="${object.y}" width="${object.width}" height="${object.height}" fill="${escapeXml(object.fill)}" stroke="${color}" stroke-width="${object.lineWidth}"/>`;
      break;

    case "ellipse":
      markup = `<ellipse cx="${centerX}" cy="${centerY}" rx="${Math.abs(object.width / 2)}" ry="${Math.abs(object.height / 2)}" fill="${escapeXml(object.fill)}" stroke="${color}" stroke-width="${object.lineWidth}"/>`;
      break;

    case "line":
      markup = `<line x1="${object.x}" y1="${object.y}" x2="${object.x + object.width}" y2="${object.y + object.height}" stroke="${color}" stroke-width="${object.lineWidth}"/>`;
      break;

    case "arrow": {
      const endX = object.x + object.width;
      const endY = object.y + object.height;
      const angle = Math.atan2(object.height, object.width);
      const headLength = 14;
      const leftX = endX - headLength * Math.cos(angle - 0.45);
      const leftY = endY - headLength * Math.sin(angle - 0.45);
      const rightX = endX - headLength * Math.cos(angle + 0.45);
      const rightY = endY - headLength * Math.sin(angle + 0.45);
      markup = `<path d="M ${object.x} ${object.y} L ${endX} ${endY} M ${endX} ${endY} L ${leftX} ${leftY} M ${endX} ${endY} L ${rightX} ${rightY}" fill="none" stroke="${color}" stroke-width="${object.lineWidth}"/>`;
      break;
    }

    case "diamond":
      markup = `<polygon points="${centerX},${object.y} ${object.x + object.width},${centerY} ${centerX},${object.y + object.height} ${object.x},${centerY}" fill="${escapeXml(object.fill)}" stroke="${color}" stroke-width="${object.lineWidth}"/>`;
      break;

    case "triangle":
      markup = `<polygon points="${centerX},${object.y} ${object.x + object.width},${object.y + object.height} ${object.x},${object.y + object.height}" fill="${escapeXml(object.fill)}" stroke="${color}" stroke-width="${object.lineWidth}"/>`;
      break;

    case "text":
    case "sticky": {
      const background =
        object.type === "sticky"
          ? `<rect x="${object.x}" y="${object.y}" width="${object.width}" height="${object.height}" fill="${escapeXml(object.fill)}"/>`
          : "";
      const textX = object.x + (object.type === "sticky" ? 12 : 0);
      const textY = object.y + (object.type === "sticky" ? 12 : 0) + object.fontSize;
      const lines = object.text.split("\n");
      const textLines = lines
        .map(
          (line, index) =>
            `<tspan x="${textX}" dy="${index === 0 ? 0 : object.fontSize * 1.35}">${escapeXml(line)}</tspan>`
        )
        .join("");
      markup = `${background}<text x="${textX}" y="${textY}" fill="${color}" font-size="${object.fontSize}" font-family="${escapeXml(object.fontFamily)}">${textLines}</text>`;
      break;
    }

    case "image":
      markup = `<image href="${escapeXml(object.src)}" x="${object.x}" y="${object.y}" width="${object.width}" height="${object.height}"/>`;
      break;
  }

  return `${groupStart}${markup}${groupEnd}`;
}

export function exportSvg(objects: WhiteboardObject[]): string {
  const content = objects.map(objectMarkup).join("\n  ");

  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1000" viewBox="0 0 1600 1000">',
    `  ${content}`,
    "</svg>",
  ].join("\n");
}
