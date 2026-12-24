import { attemptAsync } from "@skoop/std/result";
import * as m from "motion/react-m";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type { MediaItem, PlaybackEvent, CastState, Indexing, MediaFile, PlayLink } from "@skoop/contract";
import { snappy, cn, DUR } from "@skoop/ui";
import { percent } from "@/shared/format";
import { m as msg } from "@/paraglide/messages";
import { BottomBar, TopBar } from "@/player/Bars";
import { plan, remux, type Source, videoCodec } from "@/player/codecs";
import { CONTROL } from "@/player/Controls";
import { defaultAudio } from "@/player/labels";
import { feed, native } from "@/player/hls";
import { keyAction } from "@/player/keys";
import { Mini } from "@/player/Mini";
import { BigPlay, Buffering, FlashBubble, OnTv, Preparing, Unplayable } from "@/player/Overlays";
import { Remote } from "@/player/Remote";
import { creditsAt, introAt, NextUp, SkipIntro } from "@/player/Skips";
import { useCast, useCastSubtitles } from "@/player/useCast";
import { type PopOut, useFlash, useFullscreen, useIdle, usePip } from "@/player/useChrome";
import { pipLeavesPage, pipOpens } from "@/player/pip";
import { usePrefs } from "@/prefs";
import { ahead, useHold } from "@/player/useHold";
import { useMediaSession } from "@/player/useMediaSession";
import { aidOf, connectMpv, type MpvEvent, mpvPatch, sidOf } from "@/player/native";
import { useProgress } from "@/player/useProgress";
import { useRemote } from "@/player/useRemote";
import { useSubtitles } from "@/player/useSubtitles";
import { traceparent } from "@/api/http";
import { reportPlayback, reportWatch } from "@/api/watch";
import { mediaUrl } from "@/api/streams";
import { withToken } from "@/auth/session";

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
  // The player in a window of its own, where the browser has one; it shows
  // the corner's controls there.
  popOut?: PopOut;
  // Whether leaving keeps playing; off, the unmount stops the TV as well.
  keep?: boolean;
  // The episode after this one, when there is one on disk; offered in the credits.
  nextUp?: { key: string; seasonLeft: number; play: () => void };
  // The daemon's word on this file's index, when it is being built; `onIndex` asks for one.
  indexing?: Indexing;
  onIndex?: () => void;
  // The file is still downloading: how much of it is here, 0–1.
  downloading?: number;
  // Cast devices the daemon sees and what plays on them; `castTo` opens the
  // player as a remote for that device instead of playing here.
  cast?: CastState;
  castTo?: string;
};

// What sits over the picture arrives once the box has moved into or out of
// the corner, fading in rather than scaling with it. Not the flash: it
// answers a key and cannot wait.
const SETTLE = [
  "[&>:not(video,[data-flash])]:animate-in [&>:not(video,[data-flash])]:fade-in-0 [&>:not(video,[data-flash])]:fill-mode-backwards",
  "[&>:not(video,[data-flash])]:animation-duration-(--duration-fast) [&>:not(video,[data-flash])]:delay-(--duration-slow) motion-reduce:[&>:not(video,[data-flash])]:delay-0",
].join(" ");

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
  start: startAt = 0,
  onProgress,
  onClose,
  mini = false,
  onExpand,
  onDismiss,
  onPip,
  popOut,
  keep = true,
  nextUp: next,
  indexing,
  onIndex,
  downloading,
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
  const windowed = popOut?.on === true;
  // The corner's controls, in the tab's corner or filling the floating window.
  const corner = mini || windowed;
  // Into the window and back the picture jumps, as the box does in PlayerLayer.
  const [moved, setMoved] = useState({ mini, windowed, jump: false });
  if (moved.mini !== mini || moved.windowed !== windowed)
    setMoved({ mini, windowed, jump: moved.windowed !== windowed });
  const autoPip = usePrefs((p) => p.autoPip ?? false);
  // The full player owns the keyboard; the corner must not take focus from the page under it.
  useEffect(() => {
    if (!mini) page.current?.focus();
  }, [mini]);
  const engine = useRef<ReturnType<typeof feed> | undefined>(undefined);
  // Whether the <video> has had a source; a cast or a retry starts it over.
  const attached = useRef(false);
  const [viewer] = useState(() => Math.random().toString(36).slice(2, 10));
  const [audioIdx, setAudioIdx] = useState(() =>
    audio !== undefined && audio < file.audio.length ? audio : defaultAudio(file, audioLanguages),
  );
  // In the desktop shell mpv plays the file as it is, whatever its codecs.
  const [mpv] = useState(connectMpv);
  const planFor = (i: number): Source => (mpv ? { mode: "direct" } : plan(file, i));
  const [source, setSource] = useState<Source>(() => {
    const p = planFor(audioIdx);
    console.debug("[player] open", file.name, p);
    return p;
  });
  // Direct play runs on the file's own timeline; the remux lifts it.
  const lift = source.mode === "hls" ? (file.offset ?? 0) : 0;
  const overlay = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const subs = useSubtitles(el, imdbId, file, languages, lift, { overlay, canvas }, initialSub);
  // Chromecast in Chrome, AirPlay in WebKit: the browser's own picker, and
  // the <video> keeps proxying play, pause and seek to the TV.
  const remote = useRemote(el, source.mode);
  const [localTime, setTime] = useState(startAt);
  const [buffered, setBuffered] = useState(0);
  // For a file still downloading the playlist ends at the download front,
  // and the element's duration with it; the file's own duration is what the
  // scrubber spans. The front is drawn as buffered, and a seek stops at it.
  const [front, setFront] = useState<number>();
  const available = file.downloading ? front : undefined;
  const [localPaused, setPaused] = useState(true);
  const [ended, setEnded] = useState(false);
  // The TV needs what a browser would get, not what mpv plays.
  const castSource = mpv ? plan(file, audioIdx) : source;
  // Chromecast through the daemon: the TV plays what this page would, and
  // the controls below drive it instead of the <video>.
  const cast = useCast({
    state: castState,
    imdbId,
    key: file.key,
    title,
    label,
    path: () =>
      castSource.mode === "direct"
        ? mediaUrl.file(imdbId, file.key)
        : mediaUrl.hls(imdbId, file.key, {
            viewer: `tv-${viewer}`,
            audio: file.audio[audioIdx]?.index,
            aac: castSource.mode === "hls" && castSource.aac,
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
  // While the slider is held, the clock must not move under it or the
  // release seeks to where playback was.
  const [scrubbing, setScrubbing] = useState(false);
  // While the TV reports, the page shows the TV; a connecting session has no position yet.
  const mirroring = cast.phase !== "connecting";
  const time = mirroring && !scrubbing ? cast.time : localTime;
  const paused = mirroring ? !cast.playing : localPaused;
  const onTv = casting || remote.state === "connected";
  useCastSubtitles(cast, casting, subs, lift);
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
  const tell = useCallback(
    (e: Omit<PlaybackEvent, "source">) => {
      const a = attempt.current;
      if (!a) return;
      const report = {
        position: video.current?.currentTime,
        ...e,
        message: e.message?.slice(0, 300),
        source: a.source,
      };
      void reportPlayback(imdbId, file.key, report, a.trace);
    },
    [imdbId, file.key],
  );
  const fail = useCallback(
    (reason: string) => {
      tell({ event: "error", message: reason });
      setHalt({ kind: "failed", reason });
    },
    [tell],
  );
  const [localWaiting, setWaiting] = useState(true);
  const waiting = mirroring ? cast.phase === "buffering" : localWaiting;
  const [muted, setMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [rate, setRate] = useState(1);
  const { idle, wake } = useIdle(shell);
  const { flash, show, skipped } = useFlash();
  const fullscreen = useFullscreen(shell);
  const resumeAt = useRef(startAt);
  const { hold, release, stall } = useHold(() => setPaused(true));

  const [mpvDuration, setMpvDuration] = useState<number>();

  const duration = file.duration ?? el?.duration ?? mpvDuration ?? 0;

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
        console.debug(`[player] direct play failed (${why}); ${plan2.mode === "hls" ? "remuxing" : "indexing first"}`);
        return setSource(plan2);
      }
      fail(plan2?.mode === "unplayable" ? plan2.reason : why);
    },
    [file, audioIdx, tell, fail],
  );
  // The track on when a source attaches; changing it later does not re-attach.
  const subAtAttach = useEffectEvent(() => subs.sub);
  // Attach the chosen source to the one <video>; re-run when the plan or the
  // audio track changes, resuming where playback was.
  useEffect(() => {
    const v = video.current;
    if (!el || !v || casting || source.mode === "unplayable" || source.mode === "indexing") return;
    const at = resumeAt.current;
    const wasPlaying = !v.paused || !attached.current;
    attached.current = true;
    const trace = traceparent();
    attempt.current = { trace, source: source.mode, began: performance.now(), framed: false };
    tell({ event: "start", position: at, video: file.video?.codec, audio: file.audio[audioIdx]?.codec });
    console.debug(`[player] ${source.mode}${source.mode === "hls" && source.aac ? " (audio → AAC)" : ""}`);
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
          viewer,
          audio: file.audio[audioIdx]?.index,
          aac: source.aac,
          sub: subAtAttach(),
          master: native(),
          trace,
        }),
        start: at,
        onError: fail,
      });
    }
    if (wasPlaying)
      void attemptAsync("player", v.play()).orTee((f) => {
        // The hold's pause() aborts this promise; the video is still ours to resume.
        if (hold.current) return;
        setPaused(true);
        if (f.cause instanceof DOMException && f.cause.name === "NotAllowedError") setHalt({ kind: "blocked" });
      });
    return () => {
      clearTimeout(watchdog);
      release();
      engine.current?.destroy();
      engine.current = undefined;
      attempt.current = undefined;
    };
  }, [el, source, audioIdx, imdbId, file, fallback, casting, tell, fail, hold, release, viewer]);

  // mpv's events reach the page only once it listens, so nothing loads before.
  const [listening, setListening] = useState(false);
  // Counts the files mpv has opened: a sidecar can only be added to an open one.
  const [loaded, setLoaded] = useState(0);
  const onMpv = useEffectEvent((e: MpvEvent) => {
    // Loaded with pause=no, and mpv reports pause only when it changes.
    if (e.kind === "file-loaded") {
      setLoaded((n) => n + 1);
      setPaused(false);
    }
    const a = attempt.current;
    if (e.kind === "playback-restart" && a && !a.framed) {
      attempt.current = { ...a, framed: true };
      tell({ event: "first_frame", ms: Math.round(performance.now() - a.began) });
    }
    const p = mpvPatch(e);
    if (p.time !== undefined && !scrubbing) setTime(p.time);
    if (p.duration !== undefined) setMpvDuration(p.duration);
    if (p.buffered !== undefined) setBuffered(p.buffered);
    if (p.waiting !== undefined) setWaiting(p.waiting);
    if (p.ended !== undefined) setEnded(p.ended);
    if (p.paused !== undefined) setPaused(p.paused);
    if (p.paused === false) {
      setHalt(undefined);
      wake();
    }
    if (p.error !== undefined) fail(p.error || msg.playback_failed());
  });
  useEffect(() => mpv?.listen(onMpv, () => setListening(true)), [mpv]);
  useEffect(() => () => mpv?.command(["stop"]), [mpv]);
  useEffect(() => {
    if (!mpv || !listening || casting || source.mode !== "direct") return;
    attached.current = true;
    const trace = traceparent();
    attempt.current = { trace, source: source.mode, began: performance.now(), framed: false };
    tell({ event: "start", position: resumeAt.current, video: file.video?.codec, audio: file.audio[audioIdx]?.codec });
    mpv.command([
      "loadfile",
      location.origin + mediaUrl.file(imdbId, file.key, { trace }),
      "replace",
      "-1",
      `start=${resumeAt.current},aid=${aidOf(audioIdx)},pause=no`,
    ]);
    return () => {
      attempt.current = undefined;
    };
  }, [mpv, listening, casting, source, audioIdx, imdbId, file, tell]);
  // mpv draws the track itself; the delay is the offset the page would have applied.
  useEffect(() => {
    if (!mpv || loaded === 0) return;
    mpv.set("sub-delay", String(subs.offset));
    const sid = sidOf(file, subs.sub);
    if (sid !== undefined) mpv.set("sid", sid);
    else if (subs.sub !== undefined)
      mpv.command(["sub-add", location.origin + withToken(mediaUrl.subs(imdbId, file.key, subs.sub)), "cached"]);
  }, [mpv, loaded, subs.sub, subs.offset, imdbId, file]);

  // When the TV stops, local playback picks up from where the TV was — or,
  // if it never got the file, from where this page was.
  const castTime = useRef(0);
  useEffect(() => {
    if (mirroring) castTime.current = cast.time;
  }, [mirroring, cast.time]);
  const castFrom = useEffectEvent(() => (attached.current ? (video.current?.currentTime ?? time) : time));
  useEffect(() => {
    if (!casting) return;
    castTime.current = castFrom();
    video.current?.pause();
    mpv?.set("pause", "yes");
    return () => {
      resumeAt.current = castTime.current;
      attached.current = false;
      setTime(castTime.current);
    };
  }, [casting, mpv]);

  const seek = (t: number) => {
    const target = Math.min(Math.max(0, t), duration || t, available ?? Number.POSITIVE_INFINITY);
    setTime(target);
    if (casting) return cast.seek(target);
    if (video.current) video.current.currentTime = target;
    mpv?.command(["seek", String(target), "absolute"]);
  };
  // The slider starts from the clock as shown, the TV's while it plays.
  const scrub = (on: boolean) => {
    if (on && !scrubbing) setTime(time);
    setScrubbing(on);
  };

  const intro = introAt(file.skips, time);
  const credits = creditsAt(file.skips, time);
  // Cancel hides the offer until the next file; `time` alone decides when it shows.
  const [declined, setDeclined] = useState(false);
  const offer = next && !declined && (ended || credits !== undefined);
  const playNext = () => {
    void reportWatch(imdbId, file.key, { watched: true }, attempt.current?.trace);
    next?.play();
  };
  const skip = (by: number) => {
    seek(time + by);
    skipped(by);
  };
  const toggle = () => {
    if (casting) {
      show(cast.playing ? "pause" : "play");
      return cast.playing ? cast.pause() : cast.play();
    }
    if (mpv) {
      mpv.set("pause", localPaused ? "no" : "yes");
      return show(localPaused ? "play" : "pause");
    }
    const v = video.current;
    if (!v) return;
    const playing = !v.paused || hold.current !== undefined;
    release();
    if (!playing) {
      void attemptAsync("player", v.play());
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

  const onError = () => {
    const message = video.current?.error?.message || msg.playback_failed();
    if (source.mode === "direct") fallback(message);
    else fail(message);
  };

  // React does not reliably reflect these as attributes.
  useEffect(() => {
    const v = video.current;
    if (!el || !v) return;
    v.volume = volume;
    v.muted = muted;
    v.playbackRate = rate;
  }, [el, volume, muted, rate]);
  useEffect(() => {
    mpv?.set("volume", String(Math.round(volume * 100)));
    mpv?.set("mute", muted ? "yes" : "no");
    mpv?.set("speed", String(rate));
  }, [mpv, volume, muted, rate]);

  // Entering the <video>'s own floating window from the full player leaves
  // the page, as the corner would; the window is the corner then. The overlay
  // cannot follow, so the browser draws the track meanwhile.
  const pip = usePip(el, casting, popOut, (on, why) => {
    onPip?.(on);
    subs.present(on);
    if (on && !mini && pipLeavesPage(why)) onClose();
  });

  useMediaSession({
    title,
    label,
    poster: item?.poster,
    time,
    duration,
    rate,
    paused,
    actions: {
      toggle,
      skip,
      seek,
      next: next ? playNext : undefined,
      pip: (why) => pipOpens(why, autoPip) && pip.enter(why),
    },
  });

  // Without the corner, closing the remote stops the TV too, which stays
  // connected for the next cast. The desktop shell never has the corner, so
  // there the TV plays on.
  useProgress({
    imdbId,
    file,
    time,
    paused,
    duration,
    at: () => (casting ? time : attached.current ? (video.current?.currentTime ?? time) : undefined),
    last: () => (casting ? time : (video.current?.currentTime ?? time)),
    trace: () => attempt.current?.trace,
    onProgress,
    onLeave: () => !keep && !mpv && cast.leave(),
  });

  const onKey = (e: KeyboardEvent | React.KeyboardEvent) => {
    const act = keyAction(e, {
      local: !casting,
      mini: corner,
      canStep: mpv ? localPaused : (video.current?.paused ?? false),
      time,
      duration,
      volume,
      intro: intro?.end,
      toggle,
      skip,
      seek,
      setVolume: setVol,
      mute,
      fullscreen: fullscreen.toggle,
      cycleSubtitles: subs.cycle,
      rate: setRate,
      next: offer ? playNext : undefined,
      close: onClose,
      dismiss: windowed ? pip.leave : onDismiss,
      pip: pip.toggle,
      corner: windowed ? undefined : mini ? onExpand : keep ? onClose : undefined,
    });
    if (!act) return;
    e.preventDefault();
    act();
    wake();
  };
  // The full player listens on the document: full screen, a closing time
  // field or the title's hover card leave focus on <body>, outside <main>, and
  // macOS Safari does not focus what is clicked to bring it back. In the
  // floating window, that window's document.
  const onDocumentKey = useEffectEvent(onKey);
  useEffect(() => {
    if (mini && !windowed) return;
    const doc = page.current?.ownerDocument ?? document;
    doc.addEventListener("keydown", onDocumentKey);
    return () => doc.removeEventListener("keydown", onDocumentKey);
  }, [mini, windowed]);

  // Once: the daemon dedupes, but the page should not nag on every render.
  const index = useEffectEvent(() => onIndex?.());
  useEffect(() => {
    if (source.mode === "indexing") index();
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
    setSource(planFor(audioIdx));
  };
  const away = idle && !paused;
  const shown = !unplayable && !preparing;
  // mpv draws under the page: index.css clears everything above it while this is set.
  const throughPage = mpv !== undefined && !casting && shown;

  return (
    <main
      aria-label={`${title}${label ? ` ${label}` : ""}`}
      tabIndex={-1}
      ref={page}
      data-mpv={throughPage ? "" : undefined}
      className={cn(
        !throughPage && "bg-scrim",
        "text-scrim-foreground outline-none [--ring:oklch(from_var(--scrim-foreground)_l_c_h/60%)]",
        mini && !windowed ? "relative w-full" : "absolute inset-0",
      )}
      onKeyDown={mini && !windowed ? onKey : undefined}
    >
      {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events -- Space and K toggle from the document */}
      <div
        ref={shell}
        className={cn(
          "relative w-full",
          !throughPage && "bg-scrim",
          mini && !windowed && !casting ? "aspect-video" : "h-full",
          away && !casting && !corner && "cursor-none",
          SETTLE,
        )}
        // The bars beside the picture are the picture's, for a click.
        onClick={(e) => !corner && e.target === e.currentTarget && toggle()}
        onDoubleClick={(e) => !corner && e.target === e.currentTarget && fullscreen.toggle()}
        onMouseMove={wake}
        onTouchStart={wake}
      >
        {preparing && !unplayable ? (
          <Preparing ratio={indexing?.ratio} downloading={downloading} />
        ) : unplayable ? (
          <Unplayable
            reason={unplayable}
            links={links}
            download={mediaUrl.file(imdbId, file.key, { download: true })}
            onRetry={halt?.kind === "failed" ? retry : undefined}
          />
        ) : mpv ? (
          <div
            aria-hidden
            className={cn("h-full w-full", casting && "hidden")}
            onClick={toggle}
            onDoubleClick={fullscreen.toggle}
          />
        ) : (
          // Kept mounted while the TV plays: it holds AirPlay availability and
          // resumes from the TV's position when casting ends. 16:9 at either
          // size, so the move into the corner scales the picture evenly.
          <m.video
            ref={attach}
            layout
            layoutDependency={mini}
            transition={moved.jump ? { duration: 0 } : snappy(DUR.page)}
            className={cn(
              corner
                ? "h-full w-full"
                : "absolute inset-0 m-auto aspect-video w-[min(100%,100dvh*var(--aspect-video))]",
              casting && "hidden",
            )}
            playsInline
            onClick={toggle}
            onDoubleClick={fullscreen.toggle}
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
              stall(e.currentTarget, file.duration);
            }}
            onProgress={(e) => setBuffered(e.currentTarget.currentTime + ahead(e.currentTarget))}
            onDurationChange={(e) => setFront(e.currentTarget.duration)}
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
              if (!scrubbing && !hold.current) setTime(t);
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

        {corner && !(windowed && casting) && (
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
            pip={!windowed && pip.can && !pip.pip}
            onToggle={toggle}
            onStop={cast.stop}
            onPip={() => pip.enter()}
            onExpand={() => (windowed ? pip.leave() : onExpand?.())}
            onDismiss={() => (windowed ? pip.leave() : onDismiss?.())}
          />
        )}

        {(!mini || windowed) && casting && shown && (
          <Remote
            imdbId={imdbId}
            file={file}
            item={item}
            title={title}
            label={label}
            cast={cast}
            airplay={remote}
            subs={subs}
            time={time}
            duration={duration}
            paused={paused}
            onScrub={scrub}
            onTime={setTime}
            onSeek={seek}
            onSkip={skip}
            onToggle={toggle}
            className={CONTROL}
          />
        )}

        {!corner && (blocked || (paused && !waiting && shown)) && !casting && flash?.icon !== "pause" && (
          <BigPlay time={time} onPlay={toggle} />
        )}

        <FlashBubble flash={!casting && !corner ? flash : undefined} />

        {shown && (!mini || windowed) && (
          <canvas
            ref={canvas}
            aria-hidden
            data-hdr={subs.hdr ? "" : undefined}
            className={cn("subtitles pointer-events-none absolute inset-0 h-full w-full", onTv && "hidden")}
          />
        )}
        {shown && (!mini || windowed) && (
          <div
            ref={overlay}
            aria-live="off"
            data-hdr={subs.hdr ? "" : undefined}
            className={cn(
              "subtitles pointer-events-none absolute inset-x-1/20 text-center transition-[bottom] duration-(--duration-slow) ease-out",
              away ? "bottom-3/50" : "bottom-24",
              // The TV draws its own.
              onTv && "hidden",
            )}
          />
        )}

        {!corner && !casting && remote.state !== "none" && remote.state !== "available" && (
          <OnTv connected={remote.state === "connected"} />
        )}

        {!corner && waiting && !casting && shown && !flash && !blocked && <Buffering downloading={downloading} />}

        {!corner && (
          <TopBar
            away={away}
            casting={casting}
            item={item}
            lastAired={aired}
            title={title}
            label={label}
            keep={keep}
            onWake={wake}
            onClose={onClose}
          />
        )}

        {!corner && shown && !casting && (
          <BottomBar
            away={away}
            imdbId={imdbId}
            file={file}
            time={time}
            buffered={Math.max(buffered, available ?? 0)}
            available={available}
            duration={duration}
            onScrub={scrub}
            onTime={setTime}
            onSeek={seek}
            paused={paused}
            onToggle={toggle}
            volume={volume}
            muted={muted}
            onVolume={setVol}
            onMute={mute}
            rate={rate}
            audioIdx={audioIdx}
            onAudio={(i) => {
              resumeAt.current = time;
              setAudioIdx(i);
              setSource(planFor(i));
            }}
            subs={subs}
            cast={cast}
            remote={remote}
            pip={pip.can ? () => pip.enter() : undefined}
            full={fullscreen.full}
            onFullscreen={fullscreen.toggle}
          />
        )}

        {/* After the controls, so it sits above their gradient, not under it. */}
        {!corner && (intro || offer) && shown && (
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
