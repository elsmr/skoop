import { attemptAsync } from "@skoop/std/result";
import { useEffect, useState } from "react";
import type { Source } from "@/player/codecs";

export type Remote = {
  // "none": not WebKit, nothing to send to, or a source that cannot be handed over.
  state: "none" | "available" | "connecting" | "connected";
  prompt: () => void;
};

// AirPlay through the Remote Playback API, WebKit only: Safari plays HLS
// natively, so the <video> holds a URL the TV can take over, and keeps
// proxying play, pause and seek. Chromecast goes through the daemon instead
// (useCast); Chrome's own picker would only ever offer direct-play MP4s.
// Availability is only watchable once the element has a real URL, hence the
// re-run per source.
export const useRemote = (el: HTMLVideoElement | null, mode: Source["mode"]): Remote => {
  const [state, setState] = useState<Remote["state"]>("none");
  useEffect(() => {
    const r = el?.remote;
    if (!r || !("webkitShowPlaybackTargetPicker" in el) || mode === "unplayable" || mode === "indexing") return;
    const sync = () => setState(r.state === "disconnected" ? "available" : r.state);
    const onAvailable = (available: boolean) => {
      if (r.state === "disconnected") setState(available ? "available" : "none");
    };
    let watch: number | undefined;
    void attemptAsync("remote", r.watchAvailability(onAvailable)).match(
      (id) => {
        watch = id;
      },
      () => setState("none"),
    );
    r.addEventListener("connecting", sync);
    r.addEventListener("connect", sync);
    r.addEventListener("disconnect", sync);
    return () => {
      if (watch !== undefined) void attemptAsync("remote", r.cancelWatchAvailability(watch));
      r.removeEventListener("connecting", sync);
      r.removeEventListener("connect", sync);
      r.removeEventListener("disconnect", sync);
      setState("none");
    };
  }, [el, mode]);
  return { state, prompt: () => void (el && attemptAsync("remote", el.remote.prompt())) };
};
