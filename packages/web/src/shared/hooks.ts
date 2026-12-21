import { useEffect, useEffectEvent, useRef, useState } from "react";
import { toast } from "@skoop/ui";
import type { RA } from "@skoop/std/result";
import { m as msg } from "@/paraglide/messages";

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

// A change that can be taken back: a toast says what it did and offers Undo.
// Toasts sit in a polite live region and never take focus. `after` runs once
// the change, or its undoing, has landed.
export const undoable = async (
  said: string,
  run: () => RA<() => RA<unknown>>,
  { after = () => {}, description }: { after?: () => void; description?: string } = {},
) => {
  const failed = (f: { message: string }) => toast.error(f.message);
  await run().match(
    (undo) =>
      toast(said, {
        description,
        action: { label: msg.a11y14b_undo(), onClick: () => void undo().orTee(failed).then(after) },
      }),
    failed,
  );
  after();
};

// One such call: `busy` while it runs.
export const useTask = () => {
  const [busy, run] = useTasks<"busy">();
  return [busy !== undefined, <T>(call: () => RA<T>, onOk?: (data: T) => void) => run("busy", call, onOk)] as const;
};

// What the daemon has, fetched on mount; a failure is a toast and leaves the
// data unset. `reload` fetches again, and only the latest answer lands.
// Something else to fetch is another mount: key the component on it.
export const useFetched = <T>(call: () => RA<T>) => {
  const [data, setData] = useState<T>();
  const latest = useRef({ n: 0 });
  const load = () => {
    const at = latest.current;
    const n = ++at.n;
    void call().match(
      (d) => at.n === n && setData(d),
      (f) => at.n === n && toast.error(f.message),
    );
  };
  const onMount = useEffectEvent(load);
  useEffect(() => {
    const at = latest.current;
    onMount();
    return () => {
      at.n++;
    };
  }, []);
  return [data, setData, load] as const;
};
