import { createContext, useContext } from "react";
import type { User } from "../services/api";

export type Session = {
  user: User;
  setUser: (user: User | null) => void;
  /** open the login screen; a guest keeps their boards when they sign up */
  askLogin: () => void;
};

export const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("SessionContext is missing");
  return session;
}
