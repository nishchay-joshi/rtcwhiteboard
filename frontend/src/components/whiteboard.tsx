import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import "./whiteboard.css";
import type { ImageObject, Point, ResizeHandle, Shape, Stroke, TextObject, Tool, WhiteboardObject } from "../types/whiteboard";
import { getObjectBounds, hitResizeHandle, isPointInsideBounds, moveObject, resizeObject } from "../utils/whiteboard";

type Snapshot = WhiteboardObject[];
type Interaction =
    | { mode: "draw"; tool: Tool; origin: Point }
    | { mode: "move"; origin: Point; last: Point }
    | { mode: "resize"; origin: Point; handle: ResizeHandle; objectId: string }
    | { mode: "pan"; last: Point }
    | null;

const colors = ["#1f2937", "#e11d48", "#ea580c", "#ca8a04", "#16a34a", "#0891b2", "#2563eb", "#7c3aed"];
const tools: { id: Tool; label: string; icon: string; shortcut: string }[] = [
    { id: "select", label: "Select", icon: "↖", shortcut: "V" },
    { id: "hand", label: "Hand", icon: "✋", shortcut: "H" },
    { id: "pen", label: "Pen", icon: "✎", shortcut: "P" },
    { id: "rectangle", label: "Rectangle", icon: "▭", shortcut: "R" },
    { id: "ellipse", label: "Ellipse", icon: "◯", shortcut: "O" },
    { id: "line", label: "Line", icon: "／", shortcut: "L" },
    { id: "arrow", label: "Arrow", icon: "↗", shortcut: "A" },
    { id: "text", label: "Text", icon: "T", shortcut: "T" },
    { id: "sticky", label: "Sticky note", icon: "▤", shortcut: "N" },
];

function cloneObjects(objects: WhiteboardObject[]): WhiteboardObject[] {
    return objects.map(object => object.type === "stroke" ? { ...object, points: object.points.map(p => ({ ...p })) } : { ...object });
}

function Whiteboard() {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const objectsRef = useRef<WhiteboardObject[]>([]);
    const interactionRef = useRef<Interaction>(null);
    const draftRef = useRef<WhiteboardObject | null>(null);
    const imageCache = useRef<Map<string, HTMLImageElement>>(new Map());
    const historyRef = useRef<Snapshot[]>([[]]);
    const historyIndexRef = useRef(0);
    const spacePressed = useRef(false);
    const [objects, setObjects] = useState<WhiteboardObject[]>([]);
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const selectedRef = useRef<string[]>([]);
    const [tool, setTool] = useState<Tool>("select");
    const [strokeColor, setStrokeColor] = useState("#1f2937");
    const [fillColor, setFillColor] = useState("#ffffff");
    const [strokeWidth, setStrokeWidth] = useState(3);
    const [zoom, setZoom] = useState(1);
    const [pan, setPan] = useState<Point>({ x: 0, y: 0 });
    const panRef = useRef(pan);
    const zoomRef = useRef(zoom);
    const [showGrid, setShowGrid] = useState(true);
    const [snapToGrid, setSnapToGrid] = useState(false);
    const [showLayers, setShowLayers] = useState(true);
    const [showProperties, setShowProperties] = useState(true);
    const [editingText, setEditingText] = useState<{ id: string; text: string } | null>(null);
    const [status, setStatus] = useState("All changes are local");
    const [boardName, setBoardName] = useState("Untitled board");
    const [contextMenu, setContextMenu] = useState<{ x: number; y: number; objectId: string } | null>(null);

    const syncObjects = useCallback((next: WhiteboardObject[]) => {
        objectsRef.current = next;
        setObjects(next);
    }, []);

    const syncSelection = useCallback((ids: string[]) => {
        selectedRef.current = ids;
        setSelectedIds(ids);
    }, []);

    const commitHistory = useCallback((next: WhiteboardObject[]) => {
        const trimmed = historyRef.current.slice(0, historyIndexRef.current + 1);
        trimmed.push(cloneObjects(next));
        if (trimmed.length > 101) trimmed.shift();
        historyRef.current = trimmed;
        historyIndexRef.current = trimmed.length - 1;
        syncObjects(next);
    }, [syncObjects]);

    const updateView = useCallback((nextPan: Point, nextZoom: number) => {
        panRef.current = nextPan;
        zoomRef.current = nextZoom;
        setPan(nextPan);
        setZoom(nextZoom);
    }, []);

    const worldPoint = useCallback((event: { clientX: number; clientY: number }): Point | null => {
        const canvas = canvasRef.current;
        if (!canvas) return null;
        const rect = canvas.getBoundingClientRect();
        return {
            x: (event.clientX - rect.left - panRef.current.x) / zoomRef.current,
            y: (event.clientY - rect.top - panRef.current.y) / zoomRef.current,
        };
    }, []);

    const renderRef = useRef<() => void>(() => undefined);
    const drawObject = useCallback((ctx: CanvasRenderingContext2D, object: WhiteboardObject) => {
        ctx.save();
        if (object.type === "stroke") {
            ctx.strokeStyle = object.color;
            ctx.lineWidth = object.width;
            ctx.lineCap = "round";
            ctx.lineJoin = "round";
            ctx.beginPath();
            object.points.forEach((point, index) => index === 0 ? ctx.moveTo(point.x, point.y) : ctx.lineTo(point.x, point.y));
            if (object.points.length === 1) {
                ctx.lineTo(object.points[0].x + 0.01, object.points[0].y + 0.01);
            }
            ctx.stroke();
        } else if (object.type === "rectangle" || object.type === "ellipse" || object.type === "line" || object.type === "arrow") {
            ctx.strokeStyle = object.color;
            ctx.lineWidth = object.lineWidth;
            ctx.fillStyle = object.fill;
            ctx.beginPath();
            if (object.type === "rectangle") {
                ctx.rect(object.x, object.y, object.width, object.height);
                if (object.fill !== "transparent") ctx.fill();
                ctx.stroke();
            } else if (object.type === "ellipse") {
                ctx.ellipse(object.x + object.width / 2, object.y + object.height / 2, Math.max(1, Math.abs(object.width / 2)), Math.max(1, Math.abs(object.height / 2)), 0, 0, Math.PI * 2);
                if (object.fill !== "transparent") ctx.fill();
                ctx.stroke();
            } else {
                const x1 = object.x;
                const y1 = object.y;
                const x2 = object.x + object.width;
                const y2 = object.y + object.height;
                ctx.moveTo(x1, y1);
                ctx.lineTo(x2, y2);
                ctx.stroke();
                if (object.type === "arrow") {
                    const angle = Math.atan2(y2 - y1, x2 - x1);
                    const length = 13 + object.lineWidth * 2;
                    ctx.beginPath();
                    ctx.moveTo(x2, y2);
                    ctx.lineTo(x2 - length * Math.cos(angle - Math.PI / 6), y2 - length * Math.sin(angle - Math.PI / 6));
                    ctx.moveTo(x2, y2);
                    ctx.lineTo(x2 - length * Math.cos(angle + Math.PI / 6), y2 - length * Math.sin(angle + Math.PI / 6));
                    ctx.stroke();
                }
            }
        } else if (object.type === "text" || object.type === "sticky") {
            if (object.type === "sticky") {
                ctx.fillStyle = object.fill;
                ctx.fillRect(object.x, object.y, object.width, object.height);
                ctx.strokeStyle = "#e6c75a";
                ctx.strokeRect(object.x, object.y, object.width, object.height);
            }
            ctx.fillStyle = object.color;
            ctx.font = `${object.fontSize}px Inter, ui-sans-serif, system-ui, sans-serif`;
            ctx.textBaseline = "top";
            const lines = object.text.split("\n");
            lines.forEach((line, index) => ctx.fillText(line, object.x + (object.type === "sticky" ? 14 : 0), object.y + (object.type === "sticky" ? 14 : 0) + index * object.fontSize * 1.35, Math.max(10, object.width - 20)));
        } else if (object.type === "image") {
            let image = imageCache.current.get(object.src);
            if (!image) {
                image = new Image();
                image.onload = () => renderRef.current();
                image.src = object.src;
                imageCache.current.set(object.src, image);
            }
            if (image.complete && image.naturalWidth) ctx.drawImage(image, object.x, object.y, object.width, object.height);
            else {
                ctx.fillStyle = "#f1f5f9";
                ctx.fillRect(object.x, object.y, object.width, object.height);
                ctx.fillStyle = "#64748b";
                ctx.fillText("Loading image", object.x + 12, object.y + 20);
            }
        }
        ctx.restore();
    }, []);

    const render = useCallback(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        if (canvas.width !== Math.round(rect.width * dpr) || canvas.height !== Math.round(rect.height * dpr)) {
            canvas.width = Math.round(rect.width * dpr);
            canvas.height = Math.round(rect.height * dpr);
        }
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, rect.width, rect.height);
        ctx.fillStyle = "#f8fafc";
        ctx.fillRect(0, 0, rect.width, rect.height);
        if (showGrid) {
            const step = 24 * zoomRef.current;
            const ox = ((panRef.current.x % step) + step) % step;
            const oy = ((panRef.current.y % step) + step) % step;
            ctx.fillStyle = "#dce3eb";
            for (let x = ox; x < rect.width; x += step) for (let y = oy; y < rect.height; y += step) ctx.fillRect(x, y, 1, 1);
        }
        ctx.save();
        ctx.translate(panRef.current.x, panRef.current.y);
        ctx.scale(zoomRef.current, zoomRef.current);
        objectsRef.current.forEach(object => drawObject(ctx, object));
        if (draftRef.current) drawObject(ctx, draftRef.current);
        const selected = objectsRef.current.filter(object => selectedRef.current.includes(object.id));
        selected.forEach(object => {
            const b = getObjectBounds(object);
            ctx.save();
            ctx.strokeStyle = "#2563eb";
            ctx.lineWidth = 1 / zoomRef.current;
            ctx.setLineDash([5 / zoomRef.current, 4 / zoomRef.current]);
            ctx.strokeRect(b.minX - 4 / zoomRef.current, b.minY - 4 / zoomRef.current, b.maxX - b.minX + 8 / zoomRef.current, b.maxY - b.minY + 8 / zoomRef.current);
            ctx.setLineDash([]);
            const handles = [
                [b.minX, b.minY], [(b.minX + b.maxX) / 2, b.minY], [b.maxX, b.minY],
                [b.maxX, (b.minY + b.maxY) / 2], [b.maxX, b.maxY], [(b.minX + b.maxX) / 2, b.maxY],
                [b.minX, b.maxY], [b.minX, (b.minY + b.maxY) / 2],
            ];
            handles.forEach(([x, y]) => {
                const size = 8 / zoomRef.current;
                ctx.fillStyle = "#ffffff";
                ctx.strokeStyle = "#2563eb";
                ctx.lineWidth = 1.5 / zoomRef.current;
                ctx.fillRect(x - size / 2, y - size / 2, size, size);
                ctx.strokeRect(x - size / 2, y - size / 2, size, size);
            });
            const top = b.minY - 28 / zoomRef.current;
            ctx.beginPath();
            ctx.moveTo((b.minX + b.maxX) / 2, b.minY - 4 / zoomRef.current);
            ctx.lineTo((b.minX + b.maxX) / 2, top + 8 / zoomRef.current);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc((b.minX + b.maxX) / 2, top, 5 / zoomRef.current, 0, Math.PI * 2);
            ctx.fillStyle = "#ffffff";
            ctx.fill();
            ctx.stroke();
            ctx.restore();
        });
        ctx.restore();
    }, [drawObject, showGrid]);
    useEffect(() => { renderRef.current = render; render(); }, [render, objects, selectedIds, pan, zoom, showGrid]);

    const selectedObjects = useMemo(() => objects.filter(object => selectedIds.includes(object.id)), [objects, selectedIds]);
    const primary = selectedObjects[selectedObjects.length - 1] ?? null;

    const undo = useCallback(() => {
        if (historyIndexRef.current <= 0) return;
        historyIndexRef.current -= 1;
        const next = cloneObjects(historyRef.current[historyIndexRef.current]);
        syncObjects(next);
        syncSelection([]);
        setStatus("Undo");
    }, [syncObjects, syncSelection]);

    const redo = useCallback(() => {
        if (historyIndexRef.current >= historyRef.current.length - 1) return;
        historyIndexRef.current += 1;
        const next = cloneObjects(historyRef.current[historyIndexRef.current]);
        syncObjects(next);
        syncSelection([]);
        setStatus("Redo");
    }, [syncObjects, syncSelection]);

    const deleteSelected = useCallback(() => {
        if (!selectedRef.current.length) return;
        commitHistory(objectsRef.current.filter(object => !selectedRef.current.includes(object.id)));
        syncSelection([]);
    }, [commitHistory, syncSelection]);

    const duplicateSelected = useCallback(() => {
        if (!selectedRef.current.length) return;
        const copies = objectsRef.current.filter(object => selectedRef.current.includes(object.id)).map(object => {
            const copy = cloneObjects([object])[0];
            copy.id = crypto.randomUUID();
            moveObject(copy, 24, 24);
            return copy;
        });
        commitHistory([...objectsRef.current, ...copies]);
        syncSelection(copies.map(object => object.id));
    }, [commitHistory, syncSelection]);

    const copySelected = useCallback(() => {
        const selected = objectsRef.current.filter(object => selectedRef.current.includes(object.id));
        if (selected.length) void navigator.clipboard?.writeText(JSON.stringify(selected));
    }, []);

    const paste = useCallback(async () => {
        try {
            const raw = await navigator.clipboard.readText();
            const parsed = JSON.parse(raw) as WhiteboardObject[];
            if (!Array.isArray(parsed) || !parsed.every(item => item && typeof item.type === "string")) return;
            const copies = cloneObjects(parsed).map(object => { object.id = crypto.randomUUID(); moveObject(object, 24, 24); return object; });
            commitHistory([...objectsRef.current, ...copies]);
            syncSelection(copies.map(object => object.id));
        } catch { setStatus("Clipboard access unavailable"); }
    }, [commitHistory, syncSelection]);

    const bringForward = useCallback((direction: -1 | 1) => {
        const selected = new Set(selectedRef.current);
        const next = [...objectsRef.current];
        if (direction === 1) {
            for (let i = next.length - 2; i >= 0; i--) if (selected.has(next[i].id)) [next[i], next[i + 1]] = [next[i + 1], next[i]];
        } else {
            for (let i = 1; i < next.length; i++) if (selected.has(next[i].id)) [next[i], next[i - 1]] = [next[i - 1], next[i]];
        }
        commitHistory(next);
    }, [commitHistory]);

    const onPointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        if (event.button !== 0 && event.button !== 1) return;
        const point = worldPoint(event);
        if (!point) return;
        const canvas = canvasRef.current;
        canvas?.setPointerCapture(event.pointerId);
        if (event.button === 1 || tool === "hand" || spacePressed.current) {
            interactionRef.current = { mode: "pan", last: { x: event.clientX, y: event.clientY } };
            return;
        }
        if (tool === "select") {
            const selectedObject = objectsRef.current.filter(object => selectedRef.current.includes(object.id)).at(-1);
            if (selectedObject && selectedRef.current.length === 1) {
                const handle = hitResizeHandle(point, getObjectBounds(selectedObject), 9 / zoomRef.current);
                if (handle) {
                    interactionRef.current = { mode: "resize", origin: point, handle, objectId: selectedObject.id };
                    return;
                }
            }
            const hit = [...objectsRef.current].reverse().find(object => isPointInsideBounds(point, object, 5 / zoomRef.current));
            if (hit) {
                const nextSelection = event.shiftKey ? (selectedRef.current.includes(hit.id) ? selectedRef.current.filter(id => id !== hit.id) : [...selectedRef.current, hit.id]) : selectedRef.current.includes(hit.id) ? selectedRef.current : [hit.id];
                syncSelection(nextSelection);
                if (nextSelection.includes(hit.id)) interactionRef.current = { mode: "move", origin: point, last: point };
            } else if (!event.shiftKey) syncSelection([]);
            return;
        }
        if (tool === "text" || tool === "sticky") {
            const id = crypto.randomUUID();
            const item: TextObject = { id, type: tool, x: point.x, y: point.y, width: tool === "sticky" ? 190 : 240, height: tool === "sticky" ? 150 : 44, text: tool === "sticky" ? "Write a note..." : "Double-click to edit", color: "#1f2937", fill: tool === "sticky" ? "#fff1a8" : "transparent", fontSize: tool === "sticky" ? 16 : 24 };
            const next = [...objectsRef.current, item];
            commitHistory(next);
            syncSelection([id]);
            setEditingText({ id, text: item.text });
            setTool("select");
            return;
        }
        const snapped = (value: number) => snapToGrid ? Math.round(value / 24) * 24 : value;
        const start = { x: snapped(point.x), y: snapped(point.y) };
        if (tool === "pen") {
            const stroke: Stroke = { id: crypto.randomUUID(), type: "stroke", points: [start], color: strokeColor, width: strokeWidth };
            draftRef.current = stroke;
        } else {
            const shape: Shape = { id: crypto.randomUUID(), type: tool, x: start.x, y: start.y, width: 0, height: 0, color: strokeColor, fill: tool === "line" || tool === "arrow" ? "transparent" : fillColor, lineWidth: strokeWidth };
            draftRef.current = shape;
        }
        interactionRef.current = { mode: "draw", tool, origin: start };
        renderRef.current();
    };

    const onPointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        const interaction = interactionRef.current;
        if (!interaction) return;
        if (interaction.mode === "pan") {
            const dx = event.clientX - interaction.last.x;
            const dy = event.clientY - interaction.last.y;
            updateView({ x: panRef.current.x + dx, y: panRef.current.y + dy }, zoomRef.current);
            interaction.last = { x: event.clientX, y: event.clientY };
            return;
        }
        const point = worldPoint(event);
        if (!point) return;
        if (interaction.mode === "draw") {
            if (draftRef.current?.type === "stroke") draftRef.current.points.push(point);
            else if (draftRef.current && (draftRef.current.type === "rectangle" || draftRef.current.type === "ellipse" || draftRef.current.type === "line" || draftRef.current.type === "arrow")) {
                const shape = draftRef.current;
                shape.x = Math.min(interaction.origin.x, point.x);
                shape.y = Math.min(interaction.origin.y, point.y);
                shape.width = Math.abs(point.x - interaction.origin.x);
                shape.height = Math.abs(point.y - interaction.origin.y);
                if (shape.type === "line" || shape.type === "arrow") {
                    shape.x = interaction.origin.x;
                    shape.y = interaction.origin.y;
                    shape.width = point.x - interaction.origin.x;
                    shape.height = point.y - interaction.origin.y;
                }
            }
            renderRef.current();
        } else if (interaction.mode === "move") {
            const dx = point.x - interaction.last.x;
            const dy = point.y - interaction.last.y;
            objectsRef.current.filter(object => selectedRef.current.includes(object.id)).forEach(object => moveObject(object, dx, dy));
            interaction.last = point;
            syncObjects([...objectsRef.current]);
        } else if (interaction.mode === "resize") {
            const object = objectsRef.current.find(item => item.id === interaction.objectId);
            if (object) {
                const dx = point.x - interaction.origin.x;
                const dy = point.y - interaction.origin.y;
                resizeObject(object, interaction.handle, dx, dy);
                interaction.origin = point;
                syncObjects([...objectsRef.current]);
            }
        }
    };

    const onPointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
        const interaction = interactionRef.current;
        if (interaction?.mode === "draw" && draftRef.current) {
            const next = [...objectsRef.current, draftRef.current];
            draftRef.current = null;
            commitHistory(next);
            syncSelection([next[next.length - 1].id]);
        } else if (interaction?.mode === "move" || interaction?.mode === "resize") {
            commitHistory(cloneObjects(objectsRef.current));
        }
        interactionRef.current = null;
        const canvas = canvasRef.current;
        if (canvas?.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
        renderRef.current();
    };

    const zoomAt = (nextZoom: number, clientX?: number, clientY?: number) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const cx = clientX ?? rect.left + rect.width / 2;
        const cy = clientY ?? rect.top + rect.height / 2;
        const local = { x: cx - rect.left, y: cy - rect.top };
        const world = { x: (local.x - panRef.current.x) / zoomRef.current, y: (local.y - panRef.current.y) / zoomRef.current };
        const clamped = Math.min(3, Math.max(0.2, nextZoom));
        updateView({ x: local.x - world.x * clamped, y: local.y - world.y * clamped }, clamped);
    };

    const fitContent = () => {
        if (!objectsRef.current.length) { updateView({ x: 0, y: 0 }, 1); return; }
        const bounds = objectsRef.current.map(getObjectBounds);
        const minX = Math.min(...bounds.map(b => b.minX));
        const minY = Math.min(...bounds.map(b => b.minY));
        const maxX = Math.max(...bounds.map(b => b.maxX));
        const maxY = Math.max(...bounds.map(b => b.maxY));
        const canvas = canvasRef.current;
        if (!canvas) return;
        const rect = canvas.getBoundingClientRect();
        const nextZoom = Math.min(2, Math.max(0.2, Math.min((rect.width - 100) / Math.max(1, maxX - minX), (rect.height - 100) / Math.max(1, maxY - minY))));
        updateView({ x: (rect.width - (maxX - minX) * nextZoom) / 2 - minX * nextZoom, y: (rect.height - (maxY - minY) * nextZoom) / 2 - minY * nextZoom }, nextZoom);
    };

    const onWheel = (event: React.WheelEvent<HTMLCanvasElement>) => {
        if (event.ctrlKey || event.metaKey) {
            event.preventDefault();
            zoomAt(zoomRef.current * (event.deltaY < 0 ? 1.08 : 0.92), event.clientX, event.clientY);
        } else updateView({ x: panRef.current.x - event.deltaX, y: panRef.current.y - event.deltaY }, zoomRef.current);
    };

    const addImage = (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            const src = String(reader.result);
            const image = new Image();
            image.onload = () => {
                const scale = Math.min(1, 600 / image.width, 450 / image.height);
                const item: ImageObject = { id: crypto.randomUUID(), type: "image", x: 100, y: 100, width: image.width * scale, height: image.height * scale, src, name: file.name };
                commitHistory([...objectsRef.current, item]);
                syncSelection([item.id]);
            };
            image.src = src;
        };
        reader.readAsDataURL(file);
        event.target.value = "";
    };

    const editSelectedText = () => {
        if (primary && (primary.type === "text" || primary.type === "sticky")) setEditingText({ id: primary.id, text: primary.text });
    };

    const saveText = () => {
        if (!editingText) return;
        const next = cloneObjects(objectsRef.current);
        const item = next.find(object => object.id === editingText.id);
        if (item && (item.type === "text" || item.type === "sticky")) item.text = editingText.text;
        commitHistory(next);
        setEditingText(null);
    };

    const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
        if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
        const key = event.key.toLowerCase();
        if (event.code === "Space") { spacePressed.current = true; event.preventDefault(); }
        if ((event.ctrlKey || event.metaKey) && key === "z") { event.preventDefault(); event.shiftKey ? redo() : undo(); }
        else if ((event.ctrlKey || event.metaKey) && key === "y") { event.preventDefault(); redo(); }
        else if ((event.ctrlKey || event.metaKey) && key === "d") { event.preventDefault(); duplicateSelected(); }
        else if ((event.ctrlKey || event.metaKey) && key === "c") { event.preventDefault(); copySelected(); }
        else if ((event.ctrlKey || event.metaKey) && key === "v") { event.preventDefault(); void paste(); }
        else if (key === "delete" || key === "backspace") { event.preventDefault(); deleteSelected(); }
        else if (key === "escape") { syncSelection([]); setEditingText(null); setTool("select"); }
        else if (!event.ctrlKey && !event.metaKey) {
            const match = tools.find(item => item.shortcut.toLowerCase() === key);
            if (match) setTool(match.id);
        }
    };
    const onKeyUp = (event: ReactKeyboardEvent<HTMLDivElement>) => { if (event.code === "Space") spacePressed.current = false; };

    const updatePrimary = (patch: Partial<Shape | TextObject | ImageObject>) => {
        if (!primary || primary.type === "stroke") return;
        const next = cloneObjects(objectsRef.current);
        const item = next.find(object => object.id === primary.id);
        if (item && item.type !== "stroke") Object.assign(item, patch);
        commitHistory(next);
    };

    const selectAll = () => syncSelection(objectsRef.current.map(object => object.id));
    const exportPng = () => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const link = document.createElement("a");
        link.download = `${boardName.replace(/[^a-z0-9-_]/gi, "-") || "whiteboard"}.png`;
        link.href = canvas.toDataURL("image/png");
        link.click();
    };
    const exportJson = () => {
        const blob = new Blob([JSON.stringify({ name: boardName, objects: objectsRef.current }, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${boardName.replace(/[^a-z0-9-_]/gi, "-") || "whiteboard"}.json`;
        link.click();
        URL.revokeObjectURL(url);
    };
    const importJson = (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            try {
                const parsed = JSON.parse(String(reader.result)) as { objects?: WhiteboardObject[]; name?: string };
                if (Array.isArray(parsed.objects)) {
                    commitHistory(cloneObjects(parsed.objects));
                    syncSelection([]);
                    if (parsed.name) setBoardName(parsed.name);
                }
            } catch { setStatus("Invalid whiteboard file"); }
        };
        reader.readAsText(file);
        event.target.value = "";
    };

    return (
        <div className="app-shell" tabIndex={0} onKeyDown={onKeyDown} onKeyUp={onKeyUp} onBlur={() => { spacePressed.current = false; }}>
            <header className="topbar">
                <div className="brand"><div className="brand-mark">W</div><div><strong>Canvas</strong><span>Collaborative workspace</span></div></div>
                <input className="board-title" value={boardName} onChange={event => setBoardName(event.target.value)} aria-label="Board name" />
                <div className="top-actions">
                    <span className="save-status"><i />{status}</span>
                    <button className="icon-button" title="Undo (Ctrl+Z)" onClick={undo}>↶</button>
                    <button className="icon-button" title="Redo (Ctrl+Shift+Z)" onClick={redo}>↷</button>
                    <button className="secondary-button" onClick={exportJson}>Export JSON</button>
                    <button className="primary-button" onClick={exportPng}>Export PNG</button>
                </div>
            </header>
            <div className="workspace">
                <aside className="tool-rail">
                    {tools.map(item => <button key={item.id} className={`tool-button ${tool === item.id ? "active" : ""}`} title={`${item.label} (${item.shortcut})`} onClick={() => setTool(item.id)}><span>{item.icon}</span><small>{item.label}</small></button>)}
                    <div className="rail-separator" />
                    <button className="tool-button" title="Insert image" onClick={() => fileInputRef.current?.click()}><span>▧</span><small>Image</small></button>
                    <button className="tool-button" title="Import board JSON" onClick={() => document.getElementById("board-import")?.click()}><span>⇧</span><small>Import</small></button>
                    <input ref={fileInputRef} hidden type="file" accept="image/*" onChange={addImage} />
                    <input id="board-import" hidden type="file" accept="application/json,.json" onChange={importJson} />
                </aside>
                <main className="canvas-area">
                    <div className="floating-toolbar">
                        <div className="color-row"><span>Stroke</span>{colors.map(color => <button key={color} className={`color-dot ${strokeColor === color ? "chosen" : ""}`} style={{ background: color }} onClick={() => setStrokeColor(color)} aria-label={`Stroke ${color}`} />)}<label className="custom-color"><input type="color" value={strokeColor} onChange={event => setStrokeColor(event.target.value)} /></label></div>
                        <div className="toolbar-divider" />
                        <label className="width-control">Width <input type="range" min="1" max="12" value={strokeWidth} onChange={event => setStrokeWidth(Number(event.target.value))} /><b>{strokeWidth}</b></label>
                        <div className="toolbar-divider" />
                        <label className="fill-control">Fill <input type="color" value={fillColor} onChange={event => setFillColor(event.target.value)} /></label>
                    </div>
                    <canvas ref={canvasRef} className="whiteboard-canvas" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onWheel={onWheel} onContextMenu={event => {
                        event.preventDefault();
                        const point = worldPoint(event);
                        if (!point) return;
                        const hit = [...objectsRef.current].reverse().find(object => isPointInsideBounds(point, object, 3));
                        if (hit) { syncSelection([hit.id]); setContextMenu({ x: event.clientX, y: event.clientY, objectId: hit.id }); }
                    }} />
                    <div className="canvas-hint">Space + drag to pan · Ctrl/⌘ + scroll to zoom · Shift + click to multi-select</div>
                    <div className="zoom-controls"><button onClick={() => zoomAt(zoomRef.current / 1.2)}>−</button><span>{Math.round(zoom * 100)}%</span><button onClick={() => zoomAt(zoomRef.current * 1.2)}>+</button><button onClick={fitContent}>Fit</button></div>
                    <div className="canvas-options"><button className={showGrid ? "option-active" : ""} onClick={() => setShowGrid(value => !value)}>Grid</button><button className={snapToGrid ? "option-active" : ""} onClick={() => setSnapToGrid(value => !value)}>Snap</button></div>
                </main>
                <aside className="right-sidebar">
                    <div className="sidebar-tabs"><button className={showProperties ? "selected" : ""} onClick={() => { setShowProperties(true); setShowLayers(false); }}>Properties</button><button className={showLayers ? "selected" : ""} onClick={() => { setShowLayers(true); setShowProperties(false); }}>Layers</button></div>
                    {showProperties && <section className="panel-section"><div className="section-heading">Selection <span>{selectedObjects.length}</span></div>
                        {!primary ? <div className="empty-state">Select an object to inspect and edit its properties.</div> : <>
                            <div className="object-kind">{primary.type.toUpperCase()}</div>
                            {primary.type !== "stroke" && <div className="property-grid">
                                <label>X<input type="number" value={Math.round(primary.x)} onChange={event => updatePrimary({ x: Number(event.target.value) })} /></label>
                                <label>Y<input type="number" value={Math.round(primary.y)} onChange={event => updatePrimary({ y: Number(event.target.value) })} /></label>
                                <label>Width<input type="number" min="1" value={Math.round(primary.width)} onChange={event => updatePrimary({ width: Math.max(1, Number(event.target.value)) })} /></label>
                                <label>Height<input type="number" min="1" value={Math.round(primary.height)} onChange={event => updatePrimary({ height: Math.max(1, Number(event.target.value)) })} /></label>
                            </div>}
                            {(primary.type === "rectangle" || primary.type === "ellipse" || primary.type === "line" || primary.type === "arrow") && <><label className="property-label">Stroke color<input type="color" value={primary.color} onChange={event => updatePrimary({ color: event.target.value })} /></label><label className="property-label">Fill<input type="color" value={primary.fill === "transparent" ? "#ffffff" : primary.fill} onChange={event => updatePrimary({ fill: event.target.value })} /></label><label className="property-label">Stroke width<input type="range" min="1" max="16" value={primary.lineWidth} onChange={event => updatePrimary({ lineWidth: Number(event.target.value) })} /></label></>}
                            {(primary.type === "text" || primary.type === "sticky") && <><label className="property-label">Text<textarea value={primary.text} onChange={event => updatePrimary({ text: event.target.value })} /></label><label className="property-label">Font size<input type="number" min="8" max="96" value={primary.fontSize} onChange={event => updatePrimary({ fontSize: Number(event.target.value) })} /></label><label className="property-label">Text color<input type="color" value={primary.color} onChange={event => updatePrimary({ color: event.target.value })} /></label></>}
                            <div className="property-actions"><button onClick={duplicateSelected}>Duplicate</button><button onClick={deleteSelected}>Delete</button></div>
                            <div className="property-actions"><button onClick={() => bringForward(1)}>Bring forward</button><button onClick={() => bringForward(-1)}>Send backward</button></div>
                            {primary.type === "text" || primary.type === "sticky" ? <button className="wide-button" onClick={editSelectedText}>Edit text</button> : null}
                        </>}
                    </section>}
                    {showLayers && <section className="panel-section layers-panel"><div className="section-heading">Layers <span>{objects.length}</span></div>{objects.length === 0 ? <div className="empty-state">Your objects will appear here.</div> : [...objects].reverse().map(object => <button key={object.id} className={`layer-row ${selectedIds.includes(object.id) ? "layer-selected" : ""}`} onClick={() => syncSelection([object.id])}><span>{object.type === "stroke" ? "〰" : object.type === "rectangle" ? "▭" : object.type === "ellipse" ? "◯" : object.type === "image" ? "▧" : object.type === "sticky" ? "▤" : object.type === "arrow" ? "↗" : object.type === "line" ? "／" : "T"}</span><span>{object.type === "image" ? object.name : object.type === "text" || object.type === "sticky" ? object.text.slice(0, 24) : object.type}</span></button>)}</section>}
                </aside>
            </div>
            <footer className="statusbar"><span>{objects.length} objects</span><span>{selectedIds.length ? `${selectedIds.length} selected` : "Nothing selected"}</span><span>Zoom {Math.round(zoom * 100)}%</span><span className="status-spacer" /><button onClick={selectAll}>Select all</button><button onClick={deleteSelected}>Delete</button></footer>
            {editingText && <div className="modal-backdrop" onPointerDown={event => { if (event.target === event.currentTarget) saveText(); }}><div className="text-modal"><div className="modal-title">Edit text</div><textarea autoFocus value={editingText.text} onChange={event => setEditingText({ ...editingText, text: event.target.value })} /><div className="modal-actions"><button onClick={() => setEditingText(null)}>Cancel</button><button className="primary-button" onClick={saveText}>Save text</button></div></div></div>}
            {contextMenu && <div className="context-menu" style={{ left: contextMenu.x, top: contextMenu.y }} onPointerLeave={() => setContextMenu(null)}><button onClick={() => { duplicateSelected(); setContextMenu(null); }}>Duplicate</button><button onClick={() => { bringForward(1); setContextMenu(null); }}>Bring forward</button><button onClick={() => { deleteSelected(); setContextMenu(null); }}>Delete</button></div>}
        </div>
    );
}

export default Whiteboard;
