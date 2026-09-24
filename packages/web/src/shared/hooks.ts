import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { RA } from "@skoop/std/result";

// Calls to the daemon the UI waits on, several on one page: `busy` is the
// key of the one running, a failure is a toast, and `onOk` gets the data.
export const useTasks = <K extends string | number>() => {
  const [busy, setBusy] = useState<K>();
  const run = async <T>(key: K, call: () => RA<T>, onOk?: (data: T) => void) => {
    setBusy(key);
    const r = await call();
    setBusy(undefined);
    r.match(
      (data) => onOk?.(data),
      (f) => toast.error(f.message),
    );
  };
  return [busy, run] as const;
};

// One such call: `busy` while it runs.
export const useTask = () => {
  const [busy, run] = useTasks<"busy">();
  return [busy !== undefined, <T>(call: () => RA<T>, onOk?: (data: T) => void) => run("busy", call, onOk)] as const;
};

// What the daemon has for `deps`, fetched on mount and when they change; a
// failure is a toast and leaves the data unset. `reload` fetches again. A
// response that lands after `deps` moved on is dropped.
export const useFetched = <T>(call: () => RA<T>, deps: readonly unknown[] = []) => {
  const [data, setData] = useState<T>();
  const [round, setRound] = useState(0);
  useEffect(() => {
    const live = { current: true };
    void call().match(
      (d) => live.current && setData(d),
      (f) => live.current && toast.error(f.message),
    );
    return () => {
      live.current = false;
    };
  }, [...deps, round]);
  return [data, setData, () => setRound((n) => n + 1)] as const;
};
