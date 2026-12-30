import { useState, type FormEvent } from "react";
import { api, type User } from "../services/api";

type Props = { guest: User | null; onDone: (user: User) => void; onCancel?: () => void };

export default function Auth({ guest, onDone, onCancel }: Props) {
  const [mode, setMode] = useState<"login" | "signup">(guest ? "signup" : "login");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const signup = mode === "signup";

  const attempt = async (request: () => Promise<User>) => {
    setBusy(true);
    setError("");
    try {
      onDone(await request());
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const field = (name: string) => String(data.get(name) ?? "");
    void attempt(() =>
      signup ? api.signup(field("name"), field("email"), field("password")) : api.login(field("email"), field("password")),
    );
  };

  return (
    <main className="screen">
      <form className="card" onSubmit={submit}>
        <h1>{signup ? "Create your account" : "Welcome back"}</h1>
        <p>{guest ? "Your guest boards come with you." : "Draw together, live."}</p>
        {signup && (
          <label>Name<input name="name" required maxLength={60} autoComplete="name" autoFocus /></label>
        )}
        <label>Email<input name="email" type="email" required maxLength={200} autoComplete="email" autoFocus={!signup} /></label>
        <label>
          Password
          <input
            name="password" type="password" required maxLength={200} minLength={signup ? 8 : undefined}
            autoComplete={signup ? "new-password" : "current-password"}
          />
        </label>
        {error && <p className="form-error" role="alert">{error}</p>}
        <button className="btn primary" disabled={busy}>{signup ? "Sign up" : "Log in"}</button>
        <button type="button" className="link" onClick={() => { setMode(signup ? "login" : "signup"); setError(""); }}>
          {signup ? "Already have an account? Log in" : "New here? Create an account"}
        </button>
        <hr />
        {onCancel ? (
          <button type="button" className="btn" onClick={onCancel}>Not now</button>
        ) : (
          <button type="button" className="btn" disabled={busy} onClick={() => void attempt(api.guest)}>Continue as a guest</button>
        )}
      </form>
    </main>
  );
}
