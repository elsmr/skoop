import {
  Download,
  FastForward,
  Loader2,
  Maximize,
  Minimize,
  PictureInPicture2,
  Play,
  Rewind,
  RotateCcw,
  Tv,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  api,
  type CastState,
  type Indexing,
  type ItemDetail,
  type MediaFile,
  mediaUrl,
  type PlayLink,
  traceparent,
  type WatchState,
} from "@/api";
import type { MediaItem, PlaybackEvent } from "@skoop/contract";
import { Tip } from "@/components/Shortcuts";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { lastAired, percent } from "@/model";
import { m as msg } from "@/paraglide/messages";
import { plan, remux, type Source, videoCodec } from "@/player/codecs";
import { PlayPause, Scrubber, TimeField, TitleInfo, Volume } from "@/player/Controls";
import { clock, defaultAudio } from "@/player/labels";
import { AudioMenu, PlayOnMenu, SubtitleMenu } from "@/player/Menus";
import { feed, native } from "@/player/hls";
import { Mini } from "@/player/Mini";
import { Remote } from "@/player/Remote";
import { useCast } from "@/player/useCast";
import { useRemote } from "@/player/useRemote";
import { creditsAt, introAt, NextUp, SkipIntro } from "@/player/Skips";
import { useSubtitles } from "@/player/useSubtitles";
import type { Prefs } from "@/prefs";
import { debug } from "@/debug";

type Props = {
  imdbId: string;
  title: string;
  label?: string;
  // Behind the title, once the detail has loaded.
  item?: MediaItem;
  lastAired?: string;
  file: MediaFile;
  links?: PlayLink[];
  // Subtitle and audio languages to prefer, ISO 639-1, in order of preference.
  languages: string[];
  audioLanguages: string[];
  // Tracks the opener picked; otherwise the language preferences decide.
  audio?: number;
  sub?: string | null;
  // Subtitle styling is edited from the player and saved with the rest.
  prefs: Prefs;
  onPrefs: (patch: Partial<Prefs>) => void;
  start?: number;
  // Called every few seconds of playback and on pause, so the position can outlive the page.
  onProgress?: (seconds: number) => void;
  onClose: () => void;
  // Folded into a corner: the picture (or a remote row) and little else.
  // `onExpand` is the way back, `onDismiss` ends it. `onPip` reports the
  // browser's own picture-in-picture, which stands in for the corner.
  mini?: boolean;
  onExpand?: () => void;
  onDismiss?: () => void;
  onPip?: (on: boolean) => void;
  // Whether leaving keeps playing; off, the unmount stops the TV as well.
  keep?: boolean;
  // The episode after this one, when there is one on disk; offered in the credits.
  nextUp?: { key: string; seasonLeft: number; play: () => void };
  // The daemon's word on this file's index, when it is being built; `onIndex` asks for one.
  indexing?: Indexing;
  onIndex?: () => void;
  // Cast devices the daemon sees and what plays on them; `castTo` opens the
  // player as a remote for that device instead of playing here.
  cast?: CastState;
  castTo?: string;
};

// Seconds of media buffered past the playhead.
const ahead = (v: HTMLVideoElement) => {
  const { buffered: b, currentTime: t } = v;
  const at = [...Array(b.length).keys()].find((i) => b.start(i) <= t + 0.5 && t <= b.end(i));
  return at === undefined ? 0 : b.end(at) - t;
};
// The browser resumes from a stall on the first frame it gets, so a segment
// arriving late shows as a flicker of spinner and video; instead a stall
// holds until this much is in hand. A paused element may stop fetching
// before that, hence the cap on how long to wait for it.
const MIN_AHEAD = 5;
const HOLD_MAX = 8_000;

// Skips keep their key across presses so the bubble stays put and the total climbs.
type Flash = { key: number; icon: "play" | "pause" | "fwd" | "back" | "vol" | "mute"; text?: string; skipped?: number };

export const Player = ({
  imdbId,
  title,
  label,
  item,
  lastAired: aired,
  file,
  links,
  languages,
  audioLanguages,
  audio,
  sub: initialSub,
  prefs,
  onPrefs,
  start: startAt = 0,
  onProgress,
  onClose,
  mini = false,
  onExpand,
  onDismiss,
  onPip,
  keep = true,
  nextUp: next,
  indexing,
  onIndex,
  cast: castState,
  castTo,
}: Props) => {
  // Effects that need the element wait for it via state, not a ref, so they
  // run once it exists rather than once on mount.
  const video = useRef<HTMLVideoElement>(null);
  const [el, setEl] = useState<HTMLVideoElement | null>(null);
  const attach = useCallback((node: HTMLVideoElement | null) => {
    video.current = node;
    setEl(node);
  }, []);
  const shell = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLElement>(null);
  // The full player owns the keyboard; the corner must not take focus from the page under it.
  useEffect(() => {
    if (!mini) page.current?.focus();
  }, [mini]);
  const engine = useRef<ReturnType<typeof feed> | undefined>(undefined);
  const viewer = useRef(Math.random().toString(36).slice(2, 10));
  const [audioIdx, setAudioIdx] = useState(() =>
    audio !== undefined && audio < file.audio.length ? audio : defaultAudio(file, audioLanguages),
  );
  const [source, setSource] = useState<Source>(() => {
    const p = plan(file, audioIdx);
    debug("[player] open", file.name, p);
    return p;
  });
  // Direct play runs on the file's own timeline; the remux lifts it.
  const lift = source.mode === "hls" ? (file.offset ?? 0) : 0;
  const subs = useSubtitles(el, imdbId, file, languages, lift, initialSub);
  // Chromecast in Chrome, AirPlay in WebKit: the browser's own picker, and
  // the <video> keeps proxying play, pause and seek to the TV.
  const remote = useRemote(el, source.mode);
  const [time, setTime] = useState(startAt);
  const [buffered, setBuffered] = useState(0);
  const [paused, setPaused] = useState(true);
  // Chromecast through the daemon: the TV plays what this page would, and
  // the controls below drive it instead of the <video>.
  const cast = useCast({
    state: castState,
    imdbId,
    key: file.key,
    title,
    label,
    path: () =>
      source.mode === "direct"
        ? mediaUrl.file(imdbId, file.key)
        : mediaUrl.hls(imdbId, file.key, {
            viewer: `tv-${viewer.current}`,
            audio: file.audio[audioIdx]?.index,
            aac: source.mode === "hls" && source.aac,
            sub: subs.sub,
            master: true,
          }),
    // Where the TV is, or was; else where the <video> is, once it has a source.
    at: () => (casting || !attached.current ? time : (video.current?.currentTime ?? time)),
    // The style is the TV's own; the daemon adds it.
    subtitles: () => ({ subtitle: subs.sub ?? null, offset: subs.offset + lift }),
    startOn: castTo,
  });
  const casting = cast.session !== undefined || cast.starting !== undefined;
  const onTv = casting || remote.state === "connected";
  // The subtitle menu keeps working while the TV plays: what changes here is
  // sent along, but not on the render that started the cast (the load had it).
  const wasCasting = useRef(false);
  // The TV's own CC button picks too; the session says what it picked and the
  // menu follows, without echoing the pick back.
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
  // Why nothing is playing: the browser refused to start without a gesture (a
  // fresh load of this URL), or the source failed at runtime. One or the other.
  const [halt, setHalt] = useState<{ kind: "blocked" } | { kind: "failed"; reason: string } | undefined>(undefined);
  // The attempt on the <video> now: its trace, and what it has reported so far.
  const attempt = useRef<{
    trace: string;
    source: PlaybackEvent["source"];
    began: number;
    framed: boolean;
    stalled?: number;
  }>(undefined);
  const tell = (e: Omit<PlaybackEvent, "source">) => {
    const a = attempt.current;
    if (!a) return;
    const report = { position: video.current?.currentTime, ...e, message: e.message?.slice(0, 300), source: a.source };
    void api.playback(imdbId, file.key, report, a.trace);
  };
  const fail = (reason: string) => {
    tell({ event: "error", message: reason });
    setHalt({ kind: "failed", reason });
  };
  const [waiting, setWaiting] = useState(true);
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [rate, setRate] = useState(1);
  const [full, setFull] = useState(false);
  const [idle, setIdle] = useState(false);
  const [flash, setFlash] = useState<Flash>();
  const idleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const resumeAt = useRef(startAt);
  const attached = useRef(false);
  // Set while a stall holds playback (paused under the hood, not for the user).
  const hold = useRef<{ timer: ReturnType<typeof setInterval>; resuming: boolean }>(undefined);
  const release = () => {
    if (hold.current) clearInterval(hold.current.timer);
    hold.current = undefined;
  };
  const stall = (v: HTMLVideoElement) => {
    if (hold.current || v.paused) return;
    const since = Date.now();
    const timer = setInterval(() => {
      if (!hold.current || hold.current.resuming) return;
      const got = ahead(v);
      const need = Math.min(MIN_AHEAD, (v.duration || Infinity) - v.currentTime - 0.5);
      if (got < need && !(Date.now() - since > HOLD_MAX && got > 1)) return;
      hold.current = { ...hold.current, resuming: true };
      void v.play().catch(() => {
        release();
        setPaused(true);
      });
    }, 200);
    hold.current = { timer, resuming: false };
    v.pause();
  };
  // While the slider is held, timeupdate must not overwrite its value or
  // pointerup seeks to where playback was.
  const scrubbing = useRef(false);

  const duration = file.duration ?? video.current?.duration ?? 0;

  // Direct play that the browser rejects (an MKV it will not demux, a codec
  // it misreported) falls back to the remux — whether it says so with an
  // error or just never shows a frame.
  const fallback = useCallback(
    (why: string) => {
      tell({ event: "fallback", message: why });
      resumeAt.current = video.current?.currentTime ?? 0;
      const vc = file.video ? videoCodec(file.video) : undefined;
      const plan2 = vc ? remux(file, vc, file.audio[audioIdx]) : undefined;
      if (plan2?.mode === "hls" || plan2?.mode === "indexing") {
        debug(`[player] direct play failed (${why}); ${plan2.mode === "hls" ? "remuxing" : "indexing first"}`);
        return setSource(plan2);
      }
      fail(plan2?.mode === "unplayable" ? plan2.reason : why);
    },
    [file, audioIdx],
  );
  // Attach the chosen source to the one <video>; re-run when the plan or the
  // audio track changes, resuming where playback was.
  useEffect(() => {
    const v = el;
    if (!v || casting || source.mode === "unplayable" || source.mode === "indexing") return;
    const at = resumeAt.current;
    const wasPlaying = !v.paused || !attached.current;
    attached.current = true;
    const trace = traceparent();
    attempt.current = { trace, source: source.mode, began: performance.now(), framed: false };
    tell({ event: "start", position: at, video: file.video?.codec, audio: file.audio[audioIdx]?.codec });
    debug(`[player] ${source.mode}${source.mode === "hls" && source.aac ? " (audio → AAC)" : ""}`);
    const watchdog =
      source.mode === "direct"
        ? setTimeout(() => {
            if (v.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) fallback("no frame after 6s");
          }, 6_000)
        : undefined;
    if (source.mode === "direct") {
      v.src = mediaUrl.file(imdbId, file.key, { trace });
    } else {
      engine.current = feed(v, {
        url: mediaUrl.hls(imdbId, file.key, {
          viewer: viewer.current,
          audio: file.audio[audioIdx]?.index,
          aac: source.aac,
          sub: subs.sub,
          master: native(),
          trace,
        }),
        start: at,
        onError: fail,
      });
    }
    if (wasPlaying)
      void v.play().catch((e: unknown) => {
        // The hold's pause() aborts this promise; the video is still ours to resume.
        if (hold.current) return;
        setPaused(true);
        if (e instanceof DOMException && e.name === "NotAllowedError") setHalt({ kind: "blocked" });
      });
    return () => {
      clearTimeout(watchdog);
      release();
      engine.current?.destroy();
      engine.current = undefined;
      attempt.current = undefined;
    };
  }, [el, source, audioIdx, imdbId, file, fallback, casting]);

  // While the TV plays, the page mirrors it; when it stops, local playback
  // picks up from where the TV was — or, if it never got the file, from
  // where this page was. A connecting session has no position yet.
  const castTime = useRef(0);
  useEffect(() => {
    if (cast.phase === "connecting") return;
    castTime.current = cast.time;
    if (!scrubbing.current) setTime(cast.time);
    setPaused(!cast.playing);
    setWaiting(cast.phase === "buffering");
  }, [cast.phase, cast.time, cast.playing]);
  useEffect(() => {
    if (!casting) return;
    castTime.current = attached.current ? (video.current?.currentTime ?? time) : time;
    video.current?.pause();
    setPaused(true);
    return () => {
      resumeAt.current = castTime.current;
      attached.current = false;
    };
  }, [casting]);

  const seek = useCallback(
    (t: number) => {
      const target = Math.min(Math.max(0, t), duration || t);
      setTime(target);
      if (casting) return cast.seek(target);
      if (video.current) video.current.currentTime = target;
    },
    [duration, casting, cast.seek],
  );

  const show = (icon: Flash["icon"], text?: string) => setFlash({ key: Date.now(), icon, text });

  const intro = introAt(file.skips, time);
  const credits = creditsAt(file.skips, time);
  const [ended, setEnded] = useState(false);
  // Cancel hides the offer until the next file; `time` alone decides when it shows.
  const [declined, setDeclined] = useState(false);
  const offer = next && !declined && (ended || credits !== undefined);
  const playNext = () => {
    void api.watch.report(imdbId, file.key, { watched: true }, attempt.current?.trace);
    next?.play();
  };
  const skip = (by: number) => {
    seek(time + by);
    const icon = by > 0 ? "fwd" : "back";
    setFlash((f) => {
      const total = (f?.icon === icon ? (f.skipped ?? 0) : 0) + by;
      return {
        key: f?.icon === icon ? f.key : Date.now(),
        icon,
        skipped: total,
        text: `${total > 0 ? "+" : "−"}${Math.abs(total)}s`,
      };
    });
  };
  const toggle = () => {
    if (casting) {
      show(cast.playing ? "pause" : "play");
      return cast.playing ? cast.pause() : cast.play();
    }
    const v = video.current;
    if (!v) return;
    const playing = !v.paused || hold.current !== undefined;
    release();
    if (!playing) {
      void v.play().catch(() => undefined);
      show("play");
    } else {
      v.pause();
      show("pause");
    }
  };
  const setVol = (n: number) => {
    const vol = Math.min(1, Math.max(0, n));
    setVolume(vol);
    setMuted(false);
    show("vol", percent(vol));
  };
  const mute = () => {
    setMuted((x) => !x);
    show(muted ? "vol" : "mute", muted ? percent(volume) : undefined);
  };
  const fullscreen = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void shell.current?.requestFullscreen();
  };

  const onError = () => {
    const message = video.current?.error?.message || msg.playback_failed();
    if (source.mode === "direct") fallback(message);
    else fail(message);
  };

  // React does not reliably reflect these as attributes.
  useEffect(() => {
    if (!el) return;
    el.volume = volume;
    el.muted = muted;
    el.playbackRate = rate;
  }, [el, volume, muted, rate]);

  useEffect(() => {
    const onFull = () => setFull(document.fullscreenElement !== null);
    document.addEventListener("fullscreenchange", onFull);
    return () => document.removeEventListener("fullscreenchange", onFull);
  }, []);

  // The browser's own floating window. Entering it from the full player
  // leaves the page, as the corner would; the window is the corner then.
  // The overlay cannot follow, so the browser draws the track meanwhile.
  const [pip, setPip] = useState(false);
  const canPip = !casting && el !== null && document.pictureInPictureEnabled === true && !el.disablePictureInPicture;
  const enterPip = () => void el?.requestPictureInPicture().catch(() => undefined);
  useEffect(() => {
    if (!el) return;
    const enter = () => {
      setPip(true);
      onPip?.(true);
      subs.present(true);
      if (!mini) onClose();
    };
    const leave = () => {
      setPip(false);
      onPip?.(false);
      subs.present(false);
    };
    el.addEventListener("enterpictureinpicture", enter);
    el.addEventListener("leavepictureinpicture", leave);
    return () => {
      el.removeEventListener("enterpictureinpicture", enter);
      el.removeEventListener("leavepictureinpicture", leave);
    };
  }, [el, mini]);

  // What the OS shows for this playback (Now Playing, lock screen, the
  // picture-in-picture window's buttons, hardware keys) and what those do.
  // Handlers read the latest closures through a ref, so they are set once.
  const actions = useRef({ toggle, skip, seek, next: next ? playNext : undefined, paused });
  actions.current = { toggle, skip, seek, next: next ? playNext : undefined, paused };
  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms) return;
    ms.metadata = new MediaMetadata({
      title,
      artist: label ?? "",
      artwork: item?.poster ? [{ src: item.poster }] : [],
    });
  }, [title, label, item?.poster]);
  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms) return;
    const a = actions;
    const handlers: [MediaSessionAction, MediaSessionActionHandler | null][] = [
      ["play", () => a.current.paused && a.current.toggle()],
      ["pause", () => !a.current.paused && a.current.toggle()],
      ["seekbackward", (d) => a.current.skip(-(d.seekOffset ?? 10))],
      ["seekforward", (d) => a.current.skip(d.seekOffset ?? 10)],
      ["seekto", (d) => d.seekTime !== undefined && a.current.seek(d.seekTime)],
      ["nexttrack", next ? () => a.current.next?.() : null],
    ];
    // A browser that lacks an action throws on it; the rest still register.
    for (const [action, h] of handlers)
      try {
        ms.setActionHandler(action, h);
      } catch {
        /* not supported */
      }
    return () => {
      for (const [action] of handlers)
        try {
          ms.setActionHandler(action, null);
        } catch {
          /* not supported */
        }
    };
  }, [next !== undefined]);
  useEffect(() => {
    const ms = navigator.mediaSession;
    if (!ms?.setPositionState || !Number.isFinite(duration) || duration <= 0) return;
    try {
      ms.setPositionState({ duration, playbackRate: rate, position: Math.min(time, duration) });
      ms.playbackState = paused ? "paused" : "playing";
    } catch {
      /* a position past the duration during a source swap */
    }
  }, [Math.floor(time), duration, rate, paused]);
  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(undefined), 700);
    return () => clearTimeout(t);
  }, [flash]);

  const wake = () => {
    setIdle(false);
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => setIdle(true), 3_000);
  };
  useEffect(() => () => clearTimeout(idleTimer.current), []);

  // Every ten seconds of playback and on each pause, not every timeupdate:
  // the caller writes this to the URL, which browsers rate-limit.
  // Into the credits is watched, whatever the daemon's own rule would say of the position.
  const tick = Math.floor(time / 10);
  const report = (t: number) => {
    onProgress?.(t);
    void api.watch.report(
      imdbId,
      file.key,
      creditsAt(file.skips, t) ? { watched: true } : { position: t, duration: duration || undefined },
      attempt.current?.trace,
    );
  };
  useEffect(() => {
    if (casting) report(time);
    else if (attached.current) report(video.current?.currentTime ?? time);
  }, [tick, paused]);
  // Closing mid-episode is the position that matters most; the last tick
  // may be nine seconds stale. Without the corner, closing the remote stops
  // the TV too, which stays connected for the next cast.
  const latest = useRef({ time, casting, duration, leave: cast.leave });
  latest.current = { time, casting, duration, leave: cast.leave };
  useEffect(
    () => () => {
      const { time: t, casting: c, duration: d, leave } = latest.current;
      if (!keep) leave();
      const at = c ? t : (video.current?.currentTime ?? t);
      if (at > 0)
        void api.watch.report(
          imdbId,
          file.key,
          creditsAt(file.skips, at) ? { watched: true } : { position: at, duration: d || undefined },
          attempt.current?.trace,
        );
    },
    [],
  );

  // YouTube's keys.
  const onKey = (e: React.KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    // Menus own their keys (arrows, Escape, typeahead).
    if (
      e.target instanceof HTMLElement &&
      (e.target.tagName === "INPUT" || e.target.closest("[role=menu],[role=dialog]"))
    )
      return;
    const v = video.current;
    // Volume, mute and full screen are the <video>'s; while the TV plays they have nothing to act on.
    const local: Record<string, () => void> = casting
      ? {}
      : { ArrowUp: () => setVol(volume + 0.05), ArrowDown: () => setVol(volume - 0.05), m: mute, f: fullscreen };
    const handlers: Record<string, () => void> = {
      ...local,
      Escape: () => (mini ? onDismiss?.() : document.fullscreenElement ? void document.exitFullscreen() : onClose()),
      " ": toggle,
      k: toggle,
      j: () => skip(-10),
      l: () => skip(10),
      ArrowLeft: () => skip(-5),
      ArrowRight: () => skip(5),
      c: subs.cycle,
      s: () => intro?.end !== undefined && seek(intro.end),
      n: () => offer && playNext(),
      Home: () => seek(0),
      End: () => seek(duration - 1),
      ",": () => v?.paused && seek(time - 1 / 24),
      ".": () => v?.paused && seek(time + 1 / 24),
      "<": () => setRate((r) => Math.max(0.25, r - 0.25)),
      ">": () => setRate((r) => Math.min(2, r + 0.25)),
    };
    const digit = /^[0-9]$/.test(e.key) ? Number(e.key) : undefined;
    const h = digit !== undefined ? () => seek((duration * digit) / 10) : handlers[e.key];
    if (!h) return;
    e.preventDefault();
    h();
    wake();
  };

  // Once: the daemon dedupes, but the page should not nag on every render.
  useEffect(() => {
    if (source.mode === "indexing") onIndex?.();
  }, [source.mode]);

  const preparing = source.mode === "indexing" && halt?.kind !== "failed";
  const blocked = halt?.kind === "blocked" && paused;
  const unplayable =
    halt?.kind === "failed"
      ? halt.reason
      : source.mode === "unplayable"
        ? source.reason
        : indexing?.state === "failed"
          ? indexing.error
            ? msg.indexing_failed_with({ error: indexing.error })
            : msg.indexing_failed()
          : undefined;
  // A fresh plan re-attaches from where playback stopped, as if opened anew.
  const retry = () => {
    resumeAt.current = time;
    attached.current = false;
    setHalt(undefined);
    setSource(plan(file, audioIdx));
  };
  // The picture is the subject: chrome sits back until pointed at.
  const controls = "text-white/70 hover:bg-white/10 hover:text-white focus-visible:text-white";
  const glass = "border border-white/10 bg-black/40 glass";
  const skipping = flash?.icon === "fwd" || flash?.icon === "back";
  // The gradients only fade; what sits on them drifts and scales too, so no scaled edge shows.
  const away = idle && !paused;
  const fade = "transition-opacity duration-300 ease-out";
  const drift = "transition-[translate,scale] duration-300 ease-out";

  return (
    <main
      aria-label={`${title}${label ? ` ${label}` : ""}`}
      tabIndex={-1}
      ref={page}
      className={cn(
        "bg-black text-white outline-none [--ring:oklch(1_0_0/60%)]",
        mini ? "relative w-full" : "absolute inset-0",
      )}
      onKeyDown={onKey}
    >
      <div
        ref={shell}
        className={cn(
          "relative w-full bg-black",
          mini && !casting ? "aspect-video" : "h-full",
          away && !casting && !mini && "cursor-none",
        )}
        onMouseMove={wake}
        onTouchStart={wake}
      >
        {preparing && !unplayable ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
            <Loader2 className="size-8 animate-spin text-white/70" />
            <p className="text-white/80">
              {indexing?.ratio === undefined
                ? msg.preparing_for_playback()
                : `${msg.preparing_for_playback_progress()} · ${percent(indexing.ratio)}`}
            </p>
            <p className="max-w-md text-balance text-sm text-white/50">{msg.preparing_hint()}</p>
          </div>
        ) : unplayable ? (
          <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
            <p className="max-w-md text-balance text-white/80">{unplayable}</p>
            <div className="flex flex-wrap justify-center gap-2">
              {halt?.kind === "failed" && (
                <Button variant="secondary" size="sm" onClick={retry}>
                  <RotateCcw className="size-4" /> {msg.try_again()}
                </Button>
              )}
              {links?.map((l) => (
                <Button key={l.player} variant="secondary" size="sm" asChild>
                  <a href={l.url} target="_blank" rel="noreferrer">
                    <Play className="size-4" /> {msg.open_in({ name: l.player })}
                  </a>
                </Button>
              ))}
              <Button variant="secondary" size="sm" asChild>
                <a href={mediaUrl.file(imdbId, file.key, { download: true })}>
                  <Download className="size-4" /> {msg.download()}
                </a>
              </Button>
            </div>
          </div>
        ) : (
          // Kept mounted while the TV plays: it holds AirPlay availability and
          // resumes from the TV's position when casting ends.
          <video
            ref={attach}
            className={cn("h-full w-full", casting && "hidden")}
            playsInline
            onClick={toggle}
            onDoubleClick={fullscreen}
            onError={onError}
            onPlay={() => {
              setPaused(false);
              setHalt(undefined);
              if (!hold.current) wake();
              release();
            }}
            onPause={() => !hold.current && setPaused(true)}
            onWaiting={(e) => {
              const a = attempt.current;
              if (a?.framed && a.stalled === undefined && !e.currentTarget.seeking)
                attempt.current = { ...a, stalled: performance.now() };
              setWaiting(true);
              stall(e.currentTarget);
            }}
            onProgress={(e) => setBuffered(e.currentTarget.currentTime + ahead(e.currentTarget))}
            onSeeking={() => setWaiting(true)}
            onSeeked={() => !hold.current && setWaiting(false)}
            onPlaying={() => {
              const a = attempt.current;
              if (a && !a.framed) {
                attempt.current = { ...a, framed: true };
                tell({ event: "first_frame", ms: Math.round(performance.now() - a.began) });
              } else if (a?.stalled !== undefined) {
                attempt.current = { ...a, stalled: undefined };
                tell({ event: "stall", ms: Math.round(performance.now() - a.stalled) });
              }
              setWaiting(false);
              setEnded(false);
            }}
            onCanPlay={() => !hold.current && setWaiting(false)}
            onTimeUpdate={(e) => {
              const t = e.currentTarget.currentTime;
              // A hold pauses the element, which fires timeupdate before the
              // resume seek has happened: the position would read 0.
              if (!scrubbing.current && !hold.current) setTime(t);
              setBuffered(t + ahead(e.currentTarget));
              subs.tick();
            }}
            onVolumeChange={(e) => {
              setVolume(e.currentTarget.volume);
            }}
            onLoadedMetadata={(e) => {
              e.currentTarget.volume = volume;
              e.currentTarget.playbackRate = rate;
              // hls.js starts where told; direct play and Safari's native HLS need the seek.
              if (resumeAt.current > 0 && !e.currentTarget.src.startsWith("blob:"))
                e.currentTarget.currentTime = resumeAt.current;
            }}
            onRateChange={(e) => setRate(e.currentTarget.playbackRate)}
            onEnded={() => {
              setPaused(true);
              setEnded(true);
            }}
          />
        )}

        {mini && (
          <Mini
            imdbId={imdbId}
            title={title}
            label={label}
            poster={item?.poster}
            tv={casting ? ((cast.device ?? cast.starting)?.name ?? "TV") : undefined}
            paused={paused}
            waiting={waiting}
            time={time}
            duration={duration}
            pip={canPip && !pip}
            onToggle={toggle}
            onStop={cast.stop}
            onPip={enterPip}
            onExpand={() => onExpand?.()}
            onDismiss={() => onDismiss?.()}
          />
        )}

        {!mini && casting && !unplayable && !preparing && (
          <Remote
            imdbId={imdbId}
            file={file}
            item={item}
            title={title}
            label={label}
            cast={cast}
            airplay={remote}
            subs={subs}
            prefs={prefs}
            onPrefs={onPrefs}
            time={time}
            duration={duration}
            paused={paused}
            scrubbing={scrubbing}
            onTime={setTime}
            onSeek={seek}
            onSkip={skip}
            onToggle={toggle}
            className={controls}
          />
        )}

        {!mini &&
          (blocked || (paused && !waiting && !unplayable && !preparing)) &&
          !casting &&
          flash?.icon !== "pause" && (
            <Button
              variant="glass"
              onClick={toggle}
              aria-label={time > 0 ? msg.play_from({ time: clock(time) }) : msg.play()}
              className="absolute top-1/2 left-1/2 size-20 -translate-x-1/2 -translate-y-1/2 rounded-full"
            >
              <Play className="size-10 fill-current" />
            </Button>
          )}

        <AnimatePresence>
          {flash && !casting && !mini && (
            <m.div
              key={flash.key}
              initial={skipping ? { opacity: 0 } : { opacity: 0.9, scale: 0.8 }}
              animate={skipping ? { opacity: 1 } : { opacity: 0, scale: 1.4 }}
              exit={{ opacity: 0 }}
              transition={{ duration: skipping ? 0.15 : 0.7, ease: "easeOut" }}
              className={cn(
                "pointer-events-none absolute top-1/2 flex size-20 -translate-y-1/2 flex-col items-center justify-center gap-0.5 rounded-full text-white",
                glass,
                flash.icon === "back"
                  ? "left-[12%]"
                  : flash.icon === "fwd"
                    ? "right-[12%]"
                    : "left-1/2 -translate-x-1/2",
              )}
              aria-hidden
            >
              {(flash.icon === "play" || flash.icon === "pause") && (
                <PlayPause paused={flash.icon === "play"} from={flash.icon !== "play"} className="size-8" />
              )}
              {flash.icon === "fwd" && <FastForward className="size-8 fill-current" />}
              {flash.icon === "back" && <Rewind className="size-8 fill-current" />}
              {flash.icon === "vol" && <Volume2 className="size-8" />}
              {flash.icon === "mute" && <VolumeX className="size-8" />}
              {flash.text && <span className="text-xs font-medium tabular-nums">{flash.text}</span>}
            </m.div>
          )}
        </AnimatePresence>

        {!unplayable && !preparing && !mini && (
          <canvas
            ref={subs.canvas}
            aria-hidden
            data-hdr={subs.hdr ? "" : undefined}
            className={cn("subtitles pointer-events-none absolute inset-0 h-full w-full", onTv && "hidden")}
          />
        )}
        {!unplayable && !preparing && !mini && (
          <div
            ref={subs.overlay}
            aria-live="off"
            data-hdr={subs.hdr ? "" : undefined}
            className={cn(
              "subtitles pointer-events-none absolute inset-x-[5%] text-center transition-[bottom] duration-300 ease-out",
              away ? "bottom-[6%]" : "bottom-24",
              // The TV draws its own.
              onTv && "hidden",
            )}
          />
        )}

        {!mini && !casting && remote.state !== "none" && remote.state !== "available" && (
          <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-3 text-white/80">
            <Tv className="size-10" />
            <p>{remote.state === "connected" ? msg.playing_on_tv() : msg.connecting()}</p>
          </div>
        )}

        {!mini && waiting && !casting && !unplayable && !preparing && !flash && !blocked && (
          <Loader2 className="pointer-events-none absolute top-1/2 left-1/2 size-10 -translate-x-1/2 -translate-y-1/2 animate-spin text-white/70" />
        )}

        {!mini && (
          <div
            className={cn(
              "absolute inset-x-0 top-0 bg-gradient-to-b from-black/70 to-transparent px-4 pt-4 pb-12",
              fade,
              away && "opacity-0",
            )}
          >
            <div className={cn("flex origin-top items-start gap-3", drift, away && "-translate-y-2 scale-98")}>
              {casting ? (
                <div className="flex-1" />
              ) : (
                <TitleInfo item={item} lastAired={aired} title={title} label={label} onWake={wake} />
              )}
              <Tip label={keep ? msg.close_keep_playing() : msg.close()} keys={["Esc"]} side="bottom">
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className={controls}
                  onClick={onClose}
                  aria-label={msg.close_player()}
                >
                  <X className="size-5" />
                </Button>
              </Tip>
            </div>
          </div>
        )}

        {!mini && !unplayable && !preparing && !casting && (
          <div
            className={cn(
              "absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent px-4 pt-12 pb-3",
              fade,
              away && "opacity-0",
            )}
          >
            <div className={cn("origin-bottom space-y-1", drift, away && "translate-y-2 scale-98")}>
              <Scrubber
                imdbId={imdbId}
                file={file}
                time={time}
                buffered={buffered}
                duration={duration}
                scrubbing={scrubbing}
                onChange={setTime}
                onSeek={seek}
              />
              <div className="flex items-center gap-1">
                <Tip label={paused ? msg.play() : msg.pause()} keys={["Space", "k"]}>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className={controls}
                    onClick={toggle}
                    aria-label={paused ? msg.play() : msg.pause()}
                  >
                    <PlayPause paused={paused} className="size-5" />
                  </Button>
                </Tip>
                <Volume volume={volume} muted={muted} onVolume={setVol} onMute={mute} className={controls} />
                <span className="ml-1 flex items-center gap-1 text-xs tabular-nums text-white/70">
                  <TimeField time={time} onSeek={seek} />
                  <span className="text-white/50">/ {clock(duration)}</span>
                </span>
                {rate !== 1 && <span className="ml-2 text-xs text-white/60">{rate}×</span>}
                <div className="ml-auto flex items-center gap-1">
                  {file.audio.length > 1 && (
                    <AudioMenu
                      file={file}
                      audioIdx={audioIdx}
                      className={controls}
                      onPick={(i) => {
                        resumeAt.current = time;
                        setAudioIdx(i);
                        setSource(plan(file, i));
                      }}
                    />
                  )}
                  {file.subtitles.length > 0 && remote.state !== "connected" && (
                    <SubtitleMenu file={file} subs={subs} prefs={prefs} onPrefs={onPrefs} className={controls} />
                  )}
                  {(cast.devices.length > 0 || remote.state !== "none") && (
                    <PlayOnMenu cast={cast} remote={remote} className={controls} />
                  )}
                  {canPip && (
                    <Tip label={msg.picture_in_picture()}>
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        className={controls}
                        onClick={enterPip}
                        aria-label={msg.picture_in_picture()}
                      >
                        <PictureInPicture2 className="size-5" />
                      </Button>
                    </Tip>
                  )}
                  <Tip label={full ? msg.exit_full_screen() : msg.full_screen()} keys={["f"]}>
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className={controls}
                      onClick={fullscreen}
                      aria-label={full ? msg.exit_full_screen() : msg.full_screen()}
                    >
                      {full ? <Minimize className="size-5" /> : <Maximize className="size-5" />}
                    </Button>
                  </Tip>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* After the controls, so it sits above their gradient, not under it. */}
        {!mini && (intro || offer) && !unplayable && !preparing && (
          <div className="absolute right-4 bottom-24 flex flex-col items-end gap-2">
            {intro?.end !== undefined && !offer && <SkipIntro onSkip={() => seek(intro.end ?? time)} />}
            {offer && next && (
              <NextUp
                key={String(ended)}
                seasonLeft={next.seasonLeft}
                seconds={ended ? 5 : credits?.confirmed ? 10 : undefined}
                paused={paused && !ended}
                dismiss={ended ? msg.cancel() : msg.watch_credits()}
                onPlay={playNext}
                onCancel={() => {
                  setDeclined(true);
                  page.current?.focus();
                }}
              />
            )}
          </div>
        )}
      </div>
    </main>
  );
};

// The /title/:imdbId/play/:key route: finds the file behind the key, then
// hands it to the player. `start` comes from ?t=, written back through
// `onProgress` so a reload resumes. The sheet hands over the file it already
// listed through history.state, so the first render can mount <video>;
// without it (a fresh load) the files are fetched.
const isFile = (s: unknown, key: string): s is MediaFile => {
  if (typeof s !== "object" || s === null) return false;
  const o: Record<string, unknown> = { ...s };
  return (
    o.key === key &&
    typeof o.name === "string" &&
    typeof o.container === "string" &&
    typeof o.size === "number" &&
    typeof o.probed === "boolean" &&
    Array.isArray(o.audio) &&
    Array.isArray(o.subtitles)
  );
};

export const PlayerPage = ({
  imdbId,
  fileKey,
  hint,
  languages,
  audioLanguages,
  audio,
  sub,
  prefs,
  onPrefs,
  start,
  onProgress,
  onClose,
  mini,
  onExpand,
  onDismiss,
  onPip,
  onPlay,
  indexing,
  cast,
  watch,
  castTo,
}: {
  imdbId: string;
  fileKey: string;
  // The file already in hand, when the opener could not put it in history.state.
  hint?: MediaFile;
  // See Player: the corner, and the way in and out of it.
  mini?: boolean;
  onExpand?: () => void;
  onDismiss?: () => void;
  onPip?: (on: boolean) => void;
  // Another file of the same title, from the credits of this one.
  onPlay: (file: MediaFile) => void;
  languages: string[];
  audioLanguages: string[];
  // From ?a= and ?s=, when the title page picked tracks.
  audio?: number;
  sub?: string | null;
  prefs: Prefs;
  onPrefs: (patch: Partial<Prefs>) => void;
  // From ?t=; without it the daemon's saved position, once `watch` has loaded.
  start?: number;
  watch?: WatchState;
  onProgress: (seconds: number) => void;
  onClose: () => void;
  // The daemon's indexing rows, for the preparing screen's progress.
  indexing: Indexing[];
  cast?: CastState;
  castTo?: string;
}) => {
  const [detail, setDetail] = useState<ItemDetail | undefined>(undefined);
  const [files, setFiles] = useState<MediaFile[] | undefined>(() => {
    const hinted: unknown = hint ?? window.history.state;
    return isFile(hinted, fileKey) ? [hinted] : undefined;
  });
  const [links, setLinks] = useState<PlayLink[] | undefined>(undefined);
  useEffect(() => {
    void api.item(imdbId).then((r) => (r.ok ? setDetail(r.data) : toast.error(r.error.message)));
    void api.play(imdbId).then((r) => setLinks(r.ok ? r.data : []));
  }, [imdbId]);
  // A fresh file object would re-attach the source and restart playback, so
  // the hinted file stays as it is; the full list is only for what comes next.
  const [all, setAll] = useState<MediaFile[]>([]);
  useEffect(() => {
    void api.files(imdbId).then((r) => {
      if (!r.ok) return setFiles((fs) => fs ?? []);
      setAll(r.data);
      setFiles((fs) => fs ?? r.data);
    });
  }, [imdbId]);
  const file = files?.find((f) => f.key === fileKey);
  // While the daemon indexes, ask again until the file says it is done; the
  // player remounts on that flip and plays.
  const [awaiting, setAwaiting] = useState(false);
  useEffect(() => {
    if (!awaiting || file?.indexed) return;
    const t = setInterval(() => void api.files(imdbId).then((r) => r.ok && setFiles(r.data)), 1_500);
    return () => clearInterval(t);
  }, [awaiting, file?.indexed, imdbId]);
  const onIndex = () => {
    setAwaiting(true);
    void api.index(imdbId, fileKey);
  };
  const ep = detail?.seasons.flatMap((s) => s.episodes).find((e) => e.key === fileKey);
  if (files && !file)
    return (
      <main className="absolute inset-0 grid place-items-center bg-black p-8 text-center text-white">
        <div className="space-y-4">
          <p className="text-white/80">
            {detail
              ? msg.nothing_to_play_for_of({ key: fileKey, title: detail.item.title })
              : msg.nothing_to_play_for({ key: fileKey })}
          </p>
          <Button variant="secondary" size="sm" onClick={onClose}>
            {msg.back_to_the_title()}
          </Button>
        </div>
      </main>
    );
  if (!file || (start === undefined && watch === undefined))
    return <main className="absolute inset-0 bg-black" aria-busy />;
  const saved = watch?.rows.find((r) => r.imdbId === imdbId && r.key === fileKey)?.position;
  // Keys sort as S01E02 strings; the next on disk, whatever is missing between.
  const after = all.filter((f) => f.key > fileKey).toSorted((a, b) => a.key.localeCompare(b.key))[0];
  const next = after && {
    key: after.key,
    seasonLeft: all.filter((f) => f.key > fileKey && f.key.slice(0, 3) === fileKey.slice(0, 3)).length,
    play: () => onPlay(after),
  };
  return (
    <Player
      key={String(file.indexed)}
      imdbId={imdbId}
      title={detail?.item.title ?? ""}
      label={fileKey === "movie" ? undefined : `${fileKey}${ep?.title ? ` · ${ep.title}` : ""}`}
      item={detail?.item}
      lastAired={lastAired(detail)}
      file={file}
      links={links}
      languages={languages}
      audioLanguages={audioLanguages}
      audio={audio}
      sub={sub}
      prefs={prefs}
      onPrefs={onPrefs}
      start={start ?? saved}
      onProgress={onProgress}
      onClose={onClose}
      mini={mini}
      onExpand={onExpand}
      onDismiss={onDismiss}
      onPip={onPip}
      keep={prefs.miniPlayer ?? true}
      nextUp={next}
      indexing={indexing.find((x) => x.imdbId === imdbId && x.name === file.name)}
      onIndex={onIndex}
      cast={cast}
      castTo={castTo}
    />
  );
};
