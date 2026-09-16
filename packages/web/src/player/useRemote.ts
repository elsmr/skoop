import { useEffect, useState } from "react";
import type { Source } from "@/player/codecs";

export type Remote = {
  // "none": nothing to cast to, or the source cannot be handed over (MSE).
  state: "none" | "available" | "connecting" | "connected";
  // WebKit's picker is AirPlay; everyone else's is Google Cast.
  airplay: boolean;
  prompt: () => void;
};

// The Remote Playback API over the one <video>. Availability is only
// watchable once the element has a real URL, hence the re-run per source.
export const useRemote = (el: HTMLVideoElement | null, mode: Source["mode"]): Remote => {
  const [state, setState] = useState<Remote["state"]>("none");
  useEffect(() => {
    const r = el?.remote;
    if (!r || mode === "unplayable" || mode === "indexing") return;
    const sync = () => setState(r.state === "disconnected" ? "available" : r.state);
    const onAvailable = (available: boolean) => {
      if (r.state === "disconnected") setState(available ? "available" : "none");
    };
    let watch: number | undefined;
    r.watchAvailability(onAvailable)
      .then((id) => {
        watch = id;
      })
      .catch(() => setState("none"));
    r.addEventListener("connecting", sync);
    r.addEventListener("connect", sync);
    r.addEventListener("disconnect", sync);
    return () => {
      if (watch !== undefined) void r.cancelWatchAvailability(watch).catch(() => undefined);
      r.removeEventListener("connecting", sync);
      r.removeEventListener("connect", sync);
      r.removeEventListener("disconnect", sync);
      setState("none");
    };
  }, [el, mode]);
  return {
    state,
    airplay: el !== null && "webkitShowPlaybackTargetPicker" in el,
    prompt: () => void el?.remote.prompt().catch(() => undefined),
  };
};
