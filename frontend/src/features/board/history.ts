import type { WhiteboardObject } from "./types";

export class History {
  private undoStack: WhiteboardObject[][] = [];
  private redoStack: WhiteboardObject[][] = [];
  private readonly limit: number;

  constructor(limit = 100) {
    this.limit = limit;
  }

  push(objects: WhiteboardObject[]): void {
    this.undoStack.push(structuredClone(objects));

    if (this.undoStack.length > this.limit) {
      this.undoStack.shift();
    }

    this.redoStack = [];
  }

  undo(current: WhiteboardObject[]): WhiteboardObject[] | null {
    const previous = this.undoStack.pop();

    if (!previous) {
      return null;
    }

    this.redoStack.push(structuredClone(current));
    return previous;
  }

  redo(current: WhiteboardObject[]): WhiteboardObject[] | null {
    const next = this.redoStack.pop();

    if (!next) {
      return null;
    }

    this.undoStack.push(structuredClone(current));
    return next;
  }
}
