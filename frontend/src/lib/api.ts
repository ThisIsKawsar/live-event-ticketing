import { getSession, setSession, type Session } from "./session";

export class ApiError extends Error {
  constructor(
    public status: number,
    public body: any,
  ) {
    super(body?.detail ?? `The server answered with an error (${status}).`);
  }
}

export class NetworkError extends Error {
  constructor() {
    super("We could not reach the server. Check your connection and try again.");
  }
}

interface Options {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
}

export async function api<T>(path: string, options: Options = {}): Promise<T> {
  const session = getSession();
  const headers: Record<string, string> = { ...options.headers };
  if (session) headers.Authorization = `Bearer ${session.token}`;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";

  let response: Response;
  let text: string;
  try {
    response = await fetch(`/api${path}`, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: AbortSignal.timeout(10_000),
    });
    text = await response.text();
  } catch {
    throw new NetworkError();
  }

  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!response.ok) {
    if (response.status === 401 && session) setSession(null);
    throw new ApiError(response.status, body);
  }
  return body as T;
}

export async function signIn(username: string, password: string) {
  const { access } = await api<{ access: string }>("/token/", {
    method: "POST",
    body: { username, password },
  });
  const profile = await api<Omit<Session, "token">>("/session/", {
    headers: { Authorization: `Bearer ${access}` },
  });
  setSession({ token: access, ...profile });
}

export function errorMessage(error: unknown) {
  if (error instanceof NetworkError) return error.message;
  if (error instanceof ApiError) {
    if (error.status === 429) return "Too many attempts. Wait a minute, then try again.";
    if (error.status >= 500) return "Something broke on our side. Try again in a moment.";
    return error.message;
  }
  return "Something went wrong. Try again.";
}
