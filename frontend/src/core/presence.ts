import type { Element, Point } from "./types";

/** What someone is doing right now. Never saved. */
export type Presence = {
  page: string;
  cursor: Point | null;
  laser: boolean;
  sel: string[];
  /** elements as they look mid-drag, before the change is committed */
  live: Element[] | null;
};

export type Person = { id: string; user: string; name: string; guest: boolean; color: string };
export type Peer = Person & { presence: Presence | null };

/** Everyone else on the board. */
export class PresenceStore {
  readonly peers = new Map<string, Peer>();
  me: Person | null = null;
  private people: Peer[] = [];
  private listeners = new Set<() => void>();
  private moveListeners = new Set<(peer: Peer) => void>();

  /** For the UI: changes when people come and go, not when they move. */
  getPeople = () => this.people;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  };

  /** For the canvas: every movement. */
  onMove = (listener: (peer: Peer) => void) => {
    this.moveListeners.add(listener);
    return () => void this.moveListeners.delete(listener);
  };

  private changed() {
    this.people = [...this.peers.values()];
    this.listeners.forEach((l) => l());
  }

  reset(me: Person | null, peers: Peer[]) {
    this.me = me;
    this.peers.clear();
    for (const peer of peers) this.peers.set(peer.id, peer);
    this.changed();
  }

  join(person: Person) {
    this.peers.set(person.id, { ...person, presence: null });
    this.changed();
  }

  leave(id: string) {
    this.peers.delete(id);
    this.changed();
  }

  move(id: string, presence: Presence) {
    const peer = this.peers.get(id);
    if (!peer) return;
    peer.presence = presence;
    this.moveListeners.forEach((l) => l(peer));
  }
}
