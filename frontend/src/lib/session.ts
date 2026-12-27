import { useSyncExternalStore } from "react";

export interface Session {
  token: string;
  username: string;
  role: "customer" | "organizer";
}

const KEY = "session";
const listeners = new Set<() => void>();
let current: Session | null = JSON.parse(sessionStorage.getItem(KEY) ?? "null");

export function getSession() {
  return current;
}

export function setSession(session: Session | null) {
  current = session;
  if (session) sessionStorage.setItem(KEY, JSON.stringify(session));
  else sessionStorage.removeItem(KEY);
  listeners.forEach((listener) => listener());
}

export function useSession() {
  return useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, getSession);
}
