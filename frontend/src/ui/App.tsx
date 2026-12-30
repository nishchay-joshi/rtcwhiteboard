import { useEffect, useMemo, useState } from "react";
import { navigate, useRoute } from "../app/route";
import { api, ApiError, type User } from "../services/api";
import Auth from "./Auth";
import Board from "./Board";
import Boards from "./Boards";
import { SessionContext } from "./session";

/** Following an invite link: walk right in, as a guest if need be. */
function Join({ token, onUser }: { token: string; onUser: (user: User) => void }) {
  const [error, setError] = useState("");

  useEffect(() => {
    let stale = false;
    api
      .guest() // returns the current user if there is one
      .then(async (user) => {
        const { id } = await api.join(token);
        if (stale) return;
        onUser(user);
        navigate(`/b/${id}`, { replace: true });
      })
      .catch((e: Error) => !stale && setError(e.message));
    return () => { stale = true; };
  }, [token, onUser]);

  return (
    <main className="screen">
      <div className="card">
        <h1>{error || "Joining…"}</h1>
        {error && <button className="btn primary" onClick={() => navigate("/")}>Go to your boards</button>}
      </div>
    </main>
  );
}

export default function App() {
  const route = useRoute();
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState("");
  const [login, setLogin] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    api.me().then(setUser, (e: ApiError) => setError(e.message));
  }, []);

  const session = useMemo(() => user && { user, setUser, askLogin: () => setLogin(true) }, [user]);

  if (route.name === "join") return <Join token={route.token} onUser={setUser} />;
  if (error) {
    return (
      <main className="screen">
        <div className="card"><h1>{error}</h1><button className="btn primary" onClick={() => location.reload()}>Try again</button></div>
      </main>
    );
  }
  if (user === undefined) return <main className="screen" />;
  if (!session || login) {
    return (
      <Auth
        guest={user}
        onCancel={user ? () => setLogin(false) : undefined}
        onDone={(next) => { setLogin(false); setUser(next); }}
      />
    );
  }
  return (
    <SessionContext.Provider value={session}>
      {route.name === "board" ? (
        <Board
          key={route.id}
          id={route.id}
          onNoAccess={() => {
            setNotice("That board was deleted, or you no longer have access to it.");
            navigate("/", { replace: true });
          }}
        />
      ) : (
        <Boards notice={notice} onNotice={setNotice} />
      )}
    </SessionContext.Provider>
  );
}
