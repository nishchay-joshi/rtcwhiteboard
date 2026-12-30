import { useEffect, useState } from "react";
import { useActivity, useApp, useBoard, usePeople } from "../app/context";
import { describe, type Activity } from "../core/activity";
import { boundsOfElements } from "../core/geometry";
import { api } from "../services/api";
import { ago } from "./time";

const PAGE = 50;

/** Who changed what. Click a line to see the things it is about. */
export default function ActivityPanel({ board }: { board: string }) {
  const app = useApp();
  const entries = useActivity();
  const people = usePeople();
  const { doc } = useBoard();
  const [more, setMore] = useState(true);
  const [, refreshTimes] = useState(0);

  useEffect(() => {
    api.activity(board).then(
      (list) => { app.activity.add(list); setMore(list.length === PAGE); },
      (e: Error) => app.ui.toast(e.message),
    );
    const timer = window.setInterval(() => refreshTimes((n) => n + 1), 30_000);
    return () => window.clearInterval(timer);
  }, [app, board]);

  const older = () =>
    api.activity(board, entries[entries.length - 1].seq).then(
      (list) => { app.activity.add(list); setMore(list.length === PAGE); },
      (e: Error) => app.ui.toast(e.message),
    );

  const colorOf = (id: string) =>
    (app.presence.me?.user === id ? app.presence.me : people.find((p) => p.user === id))?.color ?? "var(--muted)";

  const targets = (a: Activity) => (a.page ? (doc.elements[a.page] ?? []).filter((e) => a.ids.includes(e.id)) : []);

  const show = (a: Activity) => {
    const found = targets(a);
    app.store.setPage(a.page!);
    app.ui.set({ tool: "select" });
    app.store.select(found.map((e) => e.id));
    app.controller.fit(boundsOfElements(found));
  };

  return (
    <aside className="island layers" aria-label="Activity">
      <h2>Activity</h2>
      <div className="layer-list">
        {entries.map((a) => (
          <button key={a.seq} className="activity" disabled={!targets(a).length} onClick={() => show(a)}>
            <i style={{ background: colorOf(a.user) }} />
            <span><b>{a.name}</b> {describe(a)}<small>{ago(a.at)}</small></span>
          </button>
        ))}
        {more && entries.length >= PAGE && <button className="link" onClick={() => void older()}>Show older</button>}
      </div>
    </aside>
  );
}
