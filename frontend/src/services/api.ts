import type { Activity } from "../core/activity";
import type { Doc } from "../core/types";

export type User = { id: string; name: string; email: string | null; guest: boolean };
export type BoardInfo = { id: string; name: string; updated: number; role: "owner" | "editor"; owner: string; people: number };
export type Sharing = { token: string; members: { id: string; name: string; role: "owner" | "editor"; guest: boolean }[] };

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Can't reach the server");
  }
  const data = await response.json().catch(() => null);
  if (response.ok && data !== null) return data as T;
  const detail = (data as { detail?: unknown } | null)?.detail;
  // a proxy answers 5xx with a page of its own when the backend is down
  throw new ApiError(response.status, typeof detail === "string" ? detail : "Something went wrong. Is the backend running?");
}

const id = encodeURIComponent;

export const api = {
  me: () => request<{ user: User | null }>("GET", "/auth/me").then((r) => r.user),
  guest: () => request<User>("POST", "/auth/guest"),
  signup: (name: string, email: string, password: string) => request<User>("POST", "/auth/signup", { name, email, password }),
  login: (email: string, password: string) => request<User>("POST", "/auth/login", { email, password }),
  logout: () => request("POST", "/auth/logout"),

  boards: () => request<BoardInfo[]>("GET", "/boards"),
  createBoard: (name: string, doc?: Doc) => request<{ id: string }>("POST", "/boards", { name, doc }),
  deleteBoard: (board: string) => request("DELETE", `/boards/${id(board)}`),
  join: (token: string) => request<{ id: string }>("POST", `/join/${id(token)}`),

  sharing: (board: string) => request<Sharing>("GET", `/boards/${id(board)}/share`),
  resetLink: (board: string) => request<Sharing>("POST", `/boards/${id(board)}/share/reset`),
  removeMember: (board: string, user: string) => request("DELETE", `/boards/${id(board)}/members/${id(user)}`),
  activity: (board: string, before?: number) =>
    request<Activity[]>("GET", `/boards/${id(board)}/activity?limit=50${before ? `&before=${before}` : ""}`),
};
