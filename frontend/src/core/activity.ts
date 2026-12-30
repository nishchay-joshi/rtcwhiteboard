/** One line of the log. The server writes these: see backend/app/activity.py. */
export type Activity = {
  seq: number;
  user: string;
  name: string;
  at: number;
  verb: string;
  page: string | null;
  types: string[];
  ids: string[];
  count: number;
  detail: string;
};

export class ActivityStore {
  private bySeq = new Map<number, Activity>();
  private list: Activity[] = [];
  private listeners = new Set<() => void>();

  /** Newest first. */
  get = () => this.list;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** New entries, or updated ones: "moved 1 shape" can grow into "moved 3 shapes". */
  add(entries: Activity[]) {
    for (const entry of entries) {
      const known = this.bySeq.get(entry.seq);
      if (!known || known.at <= entry.at) this.bySeq.set(entry.seq, entry);
    }
    this.list = [...this.bySeq.values()].sort((a, b) => b.seq - a.seq);
    this.listeners.forEach((l) => l());
  }
}

const NOUNS: Record<string, [string, string]> = {
  draw: ["a drawing", "drawings"],
  highlight: ["a highlight", "highlights"],
  text: ["some text", "texts"],
  sticky: ["a sticky note", "sticky notes"],
  image: ["an image", "images"],
  ellipse: ["an ellipse", "ellipses"],
  arrow: ["an arrow", "arrows"],
  hexagon: ["a hexagon", "hexagons"],
};

/** "moved 3 sticky notes", "renamed the board to Plan" */
export function describe(a: Activity): string {
  switch (a.verb) {
    case "joined": return "joined the board";
    case "created board": return "created the board";
    case "renamed board": return `renamed the board to “${a.detail}”`;
    case "added page": return `added the page “${a.detail}”`;
    case "renamed page": return `renamed a page to “${a.detail}”`;
    case "deleted page": return "deleted a page";
    case "wrote": return a.detail ? `wrote “${a.detail}”` : "cleared some text";
    case "removed": return `removed ${a.detail}`;
  }
  if (!a.count) return a.verb;
  const type = a.types.length === 1 ? a.types[0] : "";
  const [one, many] = NOUNS[type] ?? (type ? [`a ${type}`, `${type}s`] : ["an item", "items"]);
  const what = a.count === 1 ? one : `${a.count} ${many}`;
  const about = a.count === 1 && a.detail && type !== "stamp" ? ` “${a.detail}”` : "";
  return `${a.verb} ${what}${about}`;
}
