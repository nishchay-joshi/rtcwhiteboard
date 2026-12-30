import { useEffect, useState } from "react";
import { useApp } from "../app/context";
import { api, type Sharing } from "../services/api";
import Icon from "./Icon";
import { useSession } from "./session";

export default function Share({ board }: { board: string }) {
  const app = useApp();
  const { user } = useSession();
  const [sharing, setSharing] = useState<Sharing>();

  const failed = (e: Error) => app.ui.toast(e.message);
  useEffect(() => {
    api.sharing(board).then(setSharing, (e: Error) => app.ui.toast(e.message));
  }, [board, app]);

  if (!sharing) return <div className="island menu right share"><p>Loading…</p></div>;
  const link = `${location.origin}/join/${sharing.token}`;
  const owner = sharing.members.some((m) => m.id === user.id && m.role === "owner");

  return (
    <div className="island menu right share">
      <strong>Invite people</strong>
      <p>Anyone with this link can join and edit. No account needed.</p>
      <div className="share-link">
        <input readOnly aria-label="Invite link" value={link} onFocus={(e) => e.target.select()} />
        <button
          className="btn primary"
          onClick={() => navigator.clipboard.writeText(link).then(() => app.ui.toast("Link copied"), () => app.ui.toast("Copy the link by hand"))}
        >
          <Icon name="copy" size={14} />Copy
        </button>
      </div>
      {owner && (
        <button className="link" onClick={() => {
          if (window.confirm("Make a new link? The old one stops working. People already here stay.")) api.resetLink(board).then(setSharing, failed);
        }}>Make a new link</button>
      )}
      <hr />
      <ul>
        {sharing.members.map((m) => (
          <li key={m.id}>
            <span>{m.name}{m.id === user.id && " (you)"}</span>
            <small>{m.role === "owner" ? "owner" : m.guest ? "guest" : ""}</small>
            {owner && m.role !== "owner" && (
              <button className="chip danger" aria-label={`Remove ${m.name}`} onClick={() => {
                api.removeMember(board, m.id).then(() => api.sharing(board)).then(setSharing, failed);
              }}>Remove</button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
