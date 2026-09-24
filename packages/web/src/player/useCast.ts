import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api, type CastDevice, type CastSession, type CastState, type CastSubtitles } from "@/api";

// Where the cast is, as one value the remote renders from. `connecting`
// covers the click until the TV has the file: no session yet, the daemon's
// own connecting, and an idle report with no reason while the load is in
// flight (a receiver with nothing loaded yet is not a stop).
export type Phase = CastSession["state"];

export type Cast = {
  devices: CastDevice[];
  // The session showing this file, on whichever device.
  session?: CastSession;
  phase: Phase;
  // The device just picked, until the daemon reports a session for it: the
  // page is casting from the click, not from the SSE round-trip. Named once
  // the device list has arrived.
  starting?: Pick<CastDevice, "id" | "name">;
  device?: CastDevice;
  playing: boolean;
  // The TV's position now, extrapolated from its last report while it plays.
  time: number;
  start: (deviceId: string) => void;
  play: () => void;
  pause: () => void;
  seek: (seconds: number) => void;
  // Stop the TV's playback; its app stays up so the next cast skips the launch.
  stop: () => void;
  // The remote is closing: stop what plays on the TV, and nothing else.
  leave: () => void;
  // Forget an idle session without quitting the TV's app; the page plays locally.
  dismiss: () => void;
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
  // The track and offset in effect, sent along with the load.
  subtitles: () => CastSubtitles;
  // Opened to play on this device: the load goes out on mount.
  startOn?: string;
}): Cast => {
  const devices = o.state?.devices ?? [];
  const sessions = o.state?.sessions ?? [];
  const mine = `/media/${o.imdbId}/${o.key}/`;
  // The device picked here, kept while its session lasts so an idle end
  // (finished, a TV error) stays on screen; `loading` while the load is in
  // flight, before the daemon has anything to report.
  const [chosen, setChosen] = useState(o.startOn);
  const [loading, setLoading] = useState(o.startOn !== undefined);
  // Stopped from here: the session is not this page's until the TV reports idle.
  const [stopping, setStopping] = useState<string>();
  const ours = (s: CastSession) => s.path === "" || s.path.startsWith(mine);
  const session =
    sessions.find((s) => s.device === chosen && ours(s)) ??
    sessions.find((s) => s.device !== stopping && s.path.startsWith(mine) && s.state !== "idle");
  useEffect(() => {
    if (!o.state) return;
    if (chosen && !loading && !sessions.some((s) => s.device === chosen && ours(s))) setChosen(undefined);
    if (stopping && !sessions.some((s) => s.device === stopping && s.state !== "idle")) setStopping(undefined);
  }, [chosen, loading, stopping, o.state]);
  const phase: Phase =
    !session || (session.state === "idle" && loading && !session.reason) ? "connecting" : session.state;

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

  const start = (deviceId: string) => {
    setChosen(deviceId);
    setLoading(true);
    setStopping(undefined);
    setOverride(undefined);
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
          setLoading(false);
          if (!r.ok) setChosen(undefined);
          return r;
        }),
    );
  };
  useEffect(() => {
    if (o.startOn) start(o.startOn);
  }, []);

  const live = session && session.state !== "idle" && session.state !== "connecting";
  return {
    devices,
    session,
    phase,
    starting: chosen && !session ? (devices.find((d) => d.id === chosen) ?? { id: chosen, name: "TV" }) : undefined,
    device: session && devices.find((d) => d.id === session.device),
    playing,
    time: override?.time ?? (session ? position(session, now) : 0),
    start,
    play: () => command({ type: "play" }),
    pause: () => command({ type: "pause" }),
    seek: (seconds) => {
      setOverride({ at: Date.now(), time: seconds });
      command({ type: "seek", seconds });
    },
    stop: () => {
      setStopping(session?.device);
      setChosen(undefined);
      command({ type: "stop" });
    },
    leave: () => {
      if (live) void api.cast.command(session.device, { type: "stop" });
    },
    dismiss: () => setChosen(undefined),
    subtitles: (s) => command({ type: "subtitles", ...s }),
  };
};

// The subtitle menu keeps working while the TV plays: what changes here is
// sent along, but not on the render that started the cast (the load had it).
// The TV's own CC button picks too; the session says what it picked and the
// menu follows, without echoing the pick back. `lift` is the remux's shift
// of the timeline, which the TV's offset must include.
export const useCastSubtitles = (
  cast: Cast,
  casting: boolean,
  subs: { sub: string | undefined; setSub: (id: string | undefined) => void; offset: number },
  lift: number,
) => {
  const wasCasting = useRef(false);
  const tvSub = cast.session && cast.session.state !== "connecting" ? cast.session.subtitle : undefined;
  useEffect(() => {
    if (cast.session && cast.session.state !== "connecting" && tvSub !== subs.sub) subs.setSub(tvSub);
  }, [tvSub]);
  useEffect(() => {
    if (wasCasting.current && subs.sub !== cast.session?.subtitle) cast.subtitles({ subtitle: subs.sub ?? null });
  }, [subs.sub]);
  useEffect(() => {
    if (wasCasting.current) cast.subtitles({ offset: subs.offset + lift });
  }, [subs.offset, lift]);
  useEffect(() => {
    wasCasting.current = casting;
  }, [casting]);
};
