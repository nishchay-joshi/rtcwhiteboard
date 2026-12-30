import { useCallback, useEffect, useState } from "react";
import { importBoard, pickFile } from "../app/io";
import { navigate } from "../app/route";
import type { Doc } from "../core/types";
import { api, ApiError, type BoardInfo } from "../services/api";
import { localBoard, retireLocalBoard } from "../services/storage";
import Icon from "./Icon";
import { useSession } from "./session";
import { ago } from "./time";

export default function Boards({ notice, onNotice }: { notice: string; onNotice: (text: string) => void }) {
  const { user, setUser, askLogin } = useSession();
  const [boards, setBoards] = useState<BoardInfo[]>();
  const [local, setLocal] = useState<Doc | null>(null);

  const failed = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && e.status === 401) setUser(null);
      else onNotice(e instanceof ApiError ? e.message : "That is not a valid board file");
    },
    [setUser, onNotice],
  );
  const refresh = useCallback(() => api.boards().then(setBoards).catch(failed), [failed]);

  useEffect(() => {
    void refresh();
    void localBoard().then(setLocal);
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refresh]);

  const go = (path: string) => {
    onNotice("");
    navigate(path);
  };
  const create = () => api.createBoard("Untitled board").then(({ id }) => go(`/b/${id}`)).catch(failed);

  const remove = async (b: BoardInfo) => {
    const mine = b.role === "owner";
    if (!window.confirm(mine ? `Delete “${b.name}” for everyone? This can't be undone.` : `Leave “${b.name}”?`)) return;
    await (mine ? api.deleteBoard(b.id) : api.removeMember(b.id, user.id)).catch(failed);
    await refresh();
  };

  const upload = async (doc: Doc) => {
    try {
      const { id } = await api.createBoard(doc.name, doc);
      await retireLocalBoard(doc);
      go(`/b/${id}`);
    } catch (e) {
      failed(e);
    }
  };

  return (
    <main className="screen boards">
      <header>
        <h1>Boards</h1>
        <span className="who">{user.name}{user.guest && <small>guest</small>}</span>
        {user.guest ? (
          <button className="btn wide" onClick={askLogin}>Sign up or log in</button>
        ) : (
          <button className="btn wide" onClick={() => void api.logout().then(() => setUser(null)).catch(failed)}>Log out</button>
        )}
      </header>
      {notice && <p className="banner" role="status">{notice}<button className="link" onClick={() => onNotice("")}>Dismiss</button></p>}
      {user.guest && <p className="banner">You're a guest, so only this browser can open your boards. Sign up to keep them.</p>}
      {local && (
        <p className="banner">
          You have a board from before accounts: “{local.name}”.
          <button className="link" onClick={() => void upload(local)}>Move it here</button>
        </p>
      )}
      <div className="board-grid">
        <button className="board-card new" onClick={() => void create()}><Icon name="plus" size={26} />New board</button>
        {boards?.map((b) => (
          <div key={b.id} className="board-card">
            <a href={`/b/${b.id}`} onClick={(e) => {
              if (e.metaKey || e.ctrlKey || e.shiftKey) return;
              e.preventDefault();
              go(`/b/${b.id}`);
            }}>
              <strong>{b.name || "Untitled board"}</strong>
              <span>{ago(b.updated)}</span>
              <span>{b.role === "owner" ? "Yours" : `By ${b.owner}`}{b.people > 1 && ` · ${b.people} people`}</span>
            </a>
            <button className="btn" title={b.role === "owner" ? "Delete" : "Leave"} aria-label={`${b.role === "owner" ? "Delete" : "Leave"} ${b.name}`} onClick={() => void remove(b)}>
              <Icon name={b.role === "owner" ? "trash" : "close"} size={15} />
            </button>
          </div>
        ))}
      </div>
      <button className="link" onClick={() => pickFile(".json,application/json", ([f]) => { if (f) importBoard(f).catch(failed); })}>Open a board file</button>
    </main>
  );
}
