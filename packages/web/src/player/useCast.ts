import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, type CastDevice, type CastSession, type CastState, type CastSubtitles } from "@/api";

export type Cast = {
  devices: CastDevice[];
  // The session showing this file, on whichever device.
  session?: CastSession;
  device?: CastDevice;
  playing: boolean;
  // The TV's position now, extrapolated from its last report while it plays.
  time: number;
  start: (deviceId: string) => void;
  play: () => void;
  pause: () => void;
  seek: (seconds: number) => void;
  stop: () => void;
  subtitles: (o: CastSubtitles) => void;
};

const position = (s: CastSession, now: number) =>
  s.state === "playing" ? s.time + Math.max(0, now - Date.parse(s.at)) / 1000 : s.time;

// The daemon is the sender: it talks Cast to the TV and reports back over
// SSE, so this works from any browser. `path` is what the page would play,
// token included; the TV fetches it from the daemon itself.
export const useCast = (o: {
  state: CastState | undefined;
  imdbId: string;
  key: string;
  title: string;
  label?: string;
  path: () => string;
  // Where playback is when casting starts.
  at: () => number;
  // The track, offset and style in effect, sent along with the load.
  subtitles: () => CastSubtitles;
}): Cast => {
  const devices = o.state?.devices ?? [];
  const sessions = o.state?.sessions ?? [];
  // The device just picked, until the daemon's session for it shows up.
  const [chosen, setChosen] = useState<string>();
  const mine = `/media/${o.imdbId}/${o.key}/`;
  const session =
    sessions.find((s) => s.device === chosen) ?? sessions.find((s) => s.path.startsWith(mine) && s.state !== "idle");
  useEffect(() => {
    if (chosen && o.state && !sessions.some((s) => s.device === chosen)) setChosen(undefined);
  }, [chosen, o.state]);

  // A seek shows at once and holds until the TV reports past it.
  const [override, setOverride] = useState<{ at: number; time: number }>();
  const [now, setNow] = useState(Date.now());
  const playing = session?.state === "playing";
  useEffect(() => {
    if (!playing) return;
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, [playing]);
  useEffect(() => {
    if (override && session && Date.parse(session.at) > override.at) setOverride(undefined);
  }, [session?.at]);

  const run = (p: Promise<{ ok: boolean; error?: { message: string } }>) =>
    void p.then((r) => !r.ok && r.error && toast.error(r.error.message));
  const command = (c: Parameters<typeof api.cast.command>[1]) => {
    if (session) run(api.cast.command(session.device, c));
  };

  return {
    devices,
    session,
    device: session && devices.find((d) => d.id === session.device),
    playing,
    time: override?.time ?? (session ? position(session, now) : 0),
    start: (deviceId) => {
      setChosen(deviceId);
      run(
        api.cast
          .load(deviceId, {
            path: o.path(),
            start: Math.floor(o.at()),
            title: o.title,
            label: o.label,
            ...o.subtitles(),
          })
          .then((r) => {
            if (!r.ok) setChosen(undefined);
            return r;
          }),
      );
    },
    play: () => command({ type: "play" }),
    pause: () => command({ type: "pause" }),
    seek: (seconds) => {
      setOverride({ at: Date.now(), time: seconds });
      command({ type: "seek", seconds });
    },
    stop: () => command({ type: "stop" }),
    subtitles: (s) => command({ type: "subtitles", ...s }),
  };
};
