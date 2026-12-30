import { attemptAsync } from "@skoop/std/result";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import type { MediaFile } from "@skoop/contract";
import { withToken } from "@/auth/session";
import { mediaUrl } from "@/api/streams";
import { traceparent } from "@/api/http";
import { downloadFront, type MpvMedia, subtitleProps } from "@/player/mpv";
import { aidOf, type Mpv, type MpvEvent, type MpvPatch, sidOf } from "@/player/native";
import type { SubtitleStyle } from "@skoop/subtitles";

// How often the front of a file still downloading, and the line showing, are read.
const FRONT_MS = 3_000;
const LINE_MS = 250;

// What a panel covers at the right, as .cues in player.css has it.
const PANEL_W = 400;

// Playback in the desktop shell: mpv opens the file as it is, whatever its
// codecs, and draws its subtitles itself, in the viewer's style. `media` is
// its side of the seeker; without one, in a browser, this does nothing.
export const useMpv = (o: {
  mpv?: Mpv;
  media?: MpvMedia;
  imdbId: string;
  file: MediaFile;
  // Off while a TV plays.
  active: boolean;
  // Another one opens the file again, a retry say.
  attempt: unknown;
  audioIdx: number;
  volume: number;
  muted: boolean;
  subs: { sub?: string; offset: number; rate: number };
  style: SubtitleStyle;
  // Pixels the controls cover at the bottom, and whether a panel is open.
  floor: number;
  panel: boolean;
  // While a skip moves the picture, the line under it is the one being left.
  lines: boolean;
  viewer: string;
  // Where the file starts, and whether it plays; `opening` hears the trace it opens with.
  start: () => { at: number; paused: boolean };
  opening: (trace: string, paused: boolean) => void;
  closed: () => void;
  onEvent: (e: MpvEvent, news: MpvPatch) => void;
  onFront: (seconds: number | undefined) => void;
}) => {
  const {
    mpv,
    media,
    imdbId,
    file,
    active,
    attempt,
    audioIdx,
    volume,
    muted,
    subs,
    style,
    floor,
    panel,
    lines,
    viewer,
  } = o;
  // mpv's events reach the page only once it listens, so nothing loads before.
  const [listening, setListening] = useState(false);
  // Counts the files mpv has opened: a sidecar can only be added to an open one.
  const [loaded, setLoaded] = useState(0);
  const hear = useEffectEvent((e: MpvEvent) => {
    if (!media) return;
    if (e.kind === "file-loaded") setLoaded((n) => n + 1);
    o.onEvent(e, media.hear(e));
  });
  // A retry asks to listen again if the shell refused, or nothing would ever open.
  const [asked, setAsked] = useState(attempt);
  if (!listening && asked !== attempt) setAsked(attempt);
  useEffect(() => mpv?.listen(hear, () => setListening(true)), [mpv, asked]);
  useEffect(() => () => mpv?.command(["stop"]), [mpv]);

  const open = useEffectEvent(() => {
    const trace = traceparent();
    const { at, paused } = o.start();
    media?.load(at, paused);
    o.opening(trace, paused);
    mpv?.command(
      [
        "loadfile",
        location.origin + mediaUrl.file(imdbId, file.key, { trace }),
        "replace",
        "-1",
        `start=${at},aid=${aidOf(audioIdx)},pause=${paused ? "yes" : "no"}`,
      ],
      hear,
    );
  });
  const closed = useEffectEvent(() => o.closed());
  useEffect(() => {
    if (!mpv || !listening || !active) return;
    open();
    return () => closed();
  }, [mpv, listening, active, attempt, audioIdx, imdbId, file]);

  useEffect(() => {
    mpv?.set("volume", String(Math.round(volume * 100)));
    mpv?.set("mute", muted ? "yes" : "no");
  }, [mpv, volume, muted]);

  // The daemon serves a sidecar retimed; an embedded track mpv retimes itself.
  const { sub, offset, rate } = subs;
  useEffect(() => {
    if (!mpv || loaded === 0) return;
    const sid = sidOf(file, sub);
    mpv.set("sub-speed", String(sid === undefined ? 1 : rate));
    mpv.set("sub-delay", String(offset));
    if (sid !== undefined) mpv.set("sid", sid);
    else if (sub !== undefined)
      mpv.command(["sub-add", location.origin + withToken(mediaUrl.subs(imdbId, file.key, sub)), "cached"]);
  }, [mpv, loaded, sub, offset, rate, imdbId, file]);

  const [window_, setWindow] = useState(() => ({ width: innerWidth, height: innerHeight }));
  useEffect(() => {
    if (!mpv) return;
    const resized = () => setWindow({ width: innerWidth, height: innerHeight });
    addEventListener("resize", resized);
    return () => removeEventListener("resize", resized);
  }, [mpv]);
  const props = mpv && JSON.stringify(subtitleProps(style, window_, floor, panel ? PANEL_W : 0));
  // Only what changed: a window being resized would fill the queue with the rest.
  const has = useRef<Record<string, string>>({});
  useEffect(() => {
    if (!mpv || !props) return;
    const next: Record<string, string> = JSON.parse(props);
    for (const [name, value] of Object.entries(next)) if (has.current[name] !== value) mpv.set(name, value);
    has.current = next;
  }, [mpv, props]);

  useEffect(() => {
    mpv?.set("sub-visibility", lines ? "yes" : "no");
  }, [mpv, lines]);

  const front = useEffectEvent((seconds: number | undefined) => o.onFront(seconds));
  const arriving = active && file.downloading !== undefined;
  useEffect(() => {
    if (!mpv || !arriving) return;
    const url = mediaUrl.hls(imdbId, file.key, { viewer, aac: false, master: false });
    const read = () =>
      void attemptAsync(
        "front",
        fetch(url).then((r) => (r.ok ? r.text() : undefined)),
      ).map((list) => {
        if (list === undefined) return;
        const seconds = downloadFront(list);
        front(seconds);
        if (seconds === undefined) clearInterval(t);
      });
    const t = setInterval(read, FRONT_MS);
    read();
    return () => clearInterval(t);
  }, [mpv, arriving, viewer, imdbId, file]);
};

// Whether mpv has a line up, asked while somebody needs to know.
export const useMpvLine = (mpv: Mpv | undefined, asking: boolean) => {
  const [showing, setShowing] = useState<boolean>();
  useEffect(() => {
    if (!mpv || !asking) return;
    const ask = () => void mpv.get(["sub-start"]).map(([at]) => setShowing(at !== undefined));
    const t = setInterval(ask, LINE_MS);
    ask();
    return () => {
      clearInterval(t);
      setShowing(undefined);
    };
  }, [mpv, asking]);
  // Until it has answered, a line is taken to be up rather than drawn over.
  return showing ?? true;
};
