import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { Res } from "@/api/http";

// Calls to the daemon the UI waits on, several on one page: `busy` is the
// key of the one running, a failure is a toast, and `onOk` gets the data.
export const useTasks = <K extends string | number>() => {
  const [busy, setBusy] = useState<K>();
  const run = async <T>(key: K, call: () => Promise<Res<T>>, onOk?: (data: T) => void) => {
    setBusy(key);
    const r = await call();
    setBusy(undefined);
    if (!r.ok) return void toast.error(r.error.message);
    onOk?.(r.data);
  };
  return [busy, run] as const;
};

// One such call: `busy` while it runs.
export const useTask = () => {
  const [busy, run] = useTasks<"busy">();
  return [
    busy !== undefined,
    <T>(call: () => Promise<Res<T>>, onOk?: (data: T) => void) => run("busy", call, onOk),
  ] as const;
};

// What the daemon has for `deps`, fetched on mount and when they change; a
// failure is a toast and leaves the data unset. `reload` fetches again. A
// response that lands after `deps` moved on is dropped.
export const useFetched = <T>(call: () => Promise<Res<T>>, deps: readonly unknown[] = []) => {
  const [data, setData] = useState<T>();
  const [round, setRound] = useState(0);
  useEffect(() => {
    const live = { current: true };
    void call().then((r) => {
      if (!live.current) return;
      if (r.ok) setData(r.data);
      else toast.error(r.error.message);
    });
    return () => {
      live.current = false;
    };
  }, [...deps, round]);
  return [data, setData, () => setRound((n) => n + 1)] as const;
};
