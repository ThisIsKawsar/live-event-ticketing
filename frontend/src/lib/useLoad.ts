import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";
import { syncClock } from "./clock";

export function useLoad<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<unknown>(null);
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const request = ++latest.current;
    try {
      const body = await api<T & { server_time?: string }>(path);
      if (request !== latest.current) return null;
      if (body.server_time) syncClock(body.server_time);
      setData(body);
      setError(null);
      return body as T;
    } catch (failure) {
      if (request === latest.current) setError(failure);
      return null;
    }
  }, [path]);

  useEffect(() => {
    setData(null);
    setError(null);
    void reload();
    return () => {
      latest.current += 1;
    };
  }, [reload]);

  return { data, error, reload };
}
