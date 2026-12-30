import { attemptAsync } from "@skoop/std/result";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import type {
  CastState,
  Indexing,
  ItemDetail,
  MediaFile,
  MediaItem,
  PlaybackEvent,
  PlayLink,
  WatchView,
} from "@skoop/contract";
import { stepped, SUBTITLE_SIZES } from "@skoop/subtitles";
import { snappy, cn, DUR } from "@skoop/ui";
import { playerShortcut, type ShortcutId, typing } from "@/keys";
import { percent } from "@/shared/format";
import { BottomBar, keepFocus, Shades, TopBar, type Upcoming } from "@/player/Bars";
import { carried, carriedAudio, carriedSub, pickedAudio, pickedSub, useCarry } from "@/player/carry";
import { plan, remux, type Source, videoCodec } from "@/player/codecs";
import { EpisodesPanel } from "@/player/EpisodesPanel";
import { defaultAudio } from "@/player/labels";
import { feed, native } from "@/player/hls";
import { Mini } from "@/player/Mini";
import { mpvMedia, type MpvMedia } from "@/player/mpv";
import { connectMpv } from "@/player/native";
import { enterPanel, focusOn, isOn, moveAcross, moveRow, zoneOf } from "@/player/nav";
import { BigPlay, Buffering, OnTv, PlayFlash, Preparing, Unplayable } from "@/player/Overlays";
import { AudioPanel, KeysPanel, type PanelName, PlayOnPanel } from "@/player/Panel";
import { Standin } from "@/player/Preview";
import { Remote } from "@/player/Remote";
import { seeker } from "@/player/seeker";
import { targetOf } from "@/player/skip";
import { creditsAt, introAt, NextUp, SkipIntro } from "@/player/Skips";
import { SubtitlePanel, type SubtitleTab, useSubtitleStyle } from "@/player/SubtitlePanel";
import { useCast, useCastSubtitles } from "@/player/useCast";
import { type PopOut, useFullscreen, useIdle, useMoment, usePip } from "@/player/useChrome";
import { pipLeavesPage, pipOpens } from "@/player/pip";
import { usePrefs } from "@/prefs";
import { ahead, interrupted, useHold } from "@/player/useHold";
import { stillPlaying, useMediaSession } from "@/player/useMediaSession";
import { useMpv, useMpvLine } from "@/player/useMpv";
import { useProgress } from "@/player/useProgress";
import { useRemote } from "@/player/useRemote";
import { useSkipping } from "@/player/useSkipping";
import { useSubtitles } from "@/player/useSubtitles";
import { traceparent } from "@/api/http";
import { reportPlayback } from "@/api/watch";
import { mediaUrl } from "@/api/streams";
import { m as msg } from "@/paraglide/messages";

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
  // The episode after this one, when there is one to play; offered in the credits too.
  nextUp?: Upcoming;
  // A series' seasons, and what of them can be played: any file of the title, by its key.
  seasons?: ItemDetail["seasons"];
  marks?: WatchView[];
  playable: (key: string) => boolean;
  onEpisode: (key: string, on?: string) => void;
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

// What the controls cover at the bottom, which cues keep clear of (.cues in player.css).
const CONTROLS_H = 104;
// Held down, these go on; the rest are once a press.
const REPEATS: readonly ShortcutId[] = ["player.skip", "player.volume", "player.subtitleSize", "player.frame"];
// Once what was just asked for is on screen to take focus.
const soon = (run: () => void) => void requestAnimationFrame(() => run());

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
  seasons,
  marks,
  playable,
  onEpisode,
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
  const [localPaused, setPaused] = useState(true);
  // Every seek of the <video> goes through here, so that keys held down never
  // queue them up; `late` while a frame is worth standing in for.
  const [late, setLate] = useState(false);
  const [seeks] = useState(() => seeker({ late: setLate, refused: () => setPaused(true) }));
  // In the desktop shell mpv plays the file as it is, whatever its codecs, and
  // stands where the <video> does: `player` is whichever there is.
  const [mpv] = useState(connectMpv);
  const [shellMedia] = useState(() => mpv && mpvMedia(mpv));
  const player = useRef<MpvMedia | HTMLVideoElement | null>(shellMedia ?? null);
  useEffect(() => {
    if (shellMedia) seeks.attach(shellMedia);
  }, [seeks, shellMedia]);
  const attach = useCallback(
    (node: HTMLVideoElement | null) => {
      video.current = node;
      player.current = node;
      seeks.attach(node);
      setEl(node);
    },
    [seeks],
  );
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
    audio !== undefined && audio < file.audio.length
      ? audio
      : (carriedAudio(file, carried(imdbId).audio) ?? defaultAudio(file, audioLanguages)),
  );
  // What the opener picked was picked by hand too, and carries on.
  const picked = useEffectEvent(() => {
    if (audio !== undefined) pickedAudio(imdbId, file, audio);
    if (initialSub !== undefined) pickedSub(imdbId, file, initialSub ?? undefined);
  });
  useEffect(() => picked(), []);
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
  const [panel, setPanel] = useState<PanelName>();
  const [tab, setTab] = useState<SubtitleTab>("tracks");
  const [localTime, setTime] = useState(startAt);
  const [buffered, setBuffered] = useState(0);
  // For a file still downloading the playlist ends at the download front,
  // and the element's duration with it; the file's own duration is what the
  // scrubber spans. A seek stops at the front.
  const [front, setFront] = useState<number>();
  // mpv reads the file itself, which can be a little past what is listed.
  const available = file.downloading && front !== undefined ? Math.max(front, localTime, buffered) : undefined;
  // Short of the front, past which there is no frame for a seek to land on.
  const reach = available === undefined ? Number.POSITIVE_INFINITY : Math.max(0, available - 1);
  const [mpvDuration, setMpvDuration] = useState<number>();
  const [opened, setOpened] = useState(false);
  // mpv has a picture of this file up, and the page need not hide what is behind it.
  const [drawn, setDrawn] = useState(false);
  const duration = file.duration ?? el?.duration ?? mpvDuration ?? 0;
  const resumeAt = useRef(startAt);
  const { hold, release, stall } = useHold(() => setPaused(true));
  const land = (t: number) => {
    setTime(t);
    if (t < duration - 1) setEnded(false);
    if (casting) return cast.seek(t);
    seeks.to(t);
    seeks.settle();
  };
  const skipping = useSkipping({
    at: () => (casting ? place : here()),
    // Short of the end, which would be the end of the episode.
    end: Math.min(reach, Math.max(0, (duration || Infinity) - 0.5)),
    hold: () => {
      if (casting) return;
      // A stall held playback already; the skip takes over.
      release();
      seeks.hold(!localPaused);
    },
    // The TV goes once, when it settles: each seek there is a load of its own.
    move: (t) => !casting && seeks.to(t),
    land,
    cancel: (t) => {
      if (casting) return;
      seeks.to(t);
      seeks.settle();
    },
  });
  const { skip } = skipping;
  const skippingByKey = skip !== undefined && !skip.drag;
  const { idle, wake } = useIdle(shell, panel !== undefined || skip !== undefined);
  // The controls are up. A skip with them away brings back the bar alone.
  const up = !idle || localPaused || panel !== undefined;
  const subs = useSubtitles(
    el,
    imdbId,
    file,
    languages,
    lift,
    { overlay, canvas },
    up && !corner ? CONTROLS_H : 0,
    initialSub === undefined ? carriedSub(file, carried(imdbId).sub) : initialSub,
  );
  // Chromecast in Chrome, AirPlay in WebKit: the browser's own picker, and
  // the <video> keeps proxying play, pause and seek to the TV.
  const remote = useRemote(el, source.mode);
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
    at: () => (casting ? place : here()),
    // The style is the TV's own; the daemon adds it.
    subtitles: () => ({ subtitle: subs.sub ?? null, offset: subs.offset + lift }),
    startOn: castTo,
  });
  const casting = cast.session !== undefined || cast.starting !== undefined;
  // While the TV reports, the page shows the TV; a connecting session has no position yet.
  const mirroring = cast.phase !== "connecting";
  // Where playback is, and where a skip or a drag has got to: the clock shows
  // that one, and nothing else hears of it until it lands.
  const place = mirroring ? cast.time : localTime;
  const time = skip ? targetOf(skip) : place;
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
  // Where playback is to the second. Before its first frame the element is at 0,
  // wherever it is about to start.
  const here = () => seeks.going() ?? (attempt.current?.framed ? player.current?.currentTime : undefined) ?? place;
  const tell = useCallback(
    (e: Omit<PlaybackEvent, "source">) => {
      const a = attempt.current;
      if (!a) return;
      const report = {
        position: player.current?.currentTime,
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
  const { volume, muted } = useCarry();
  const [flash, flashPlay] = useMoment<number>(DUR.flash * 1000);
  // A key changed the level, or the size of the subtitles: each shows for a moment.
  const [volumeOpen, openVolume] = useMoment<true>(1_200);
  const [sizing, showSize] = useMoment<true>(1_200);
  // The pause was asked for here, so the middle button starts as its bars.
  const [pausing, setPausing] = useState(false);
  const fullscreen = useFullscreen(shell);

  // Direct play that the browser rejects (an MKV it will not demux, a codec
  // it misreported) falls back to the remux — whether it says so with an
  // error or just never shows a frame.
  const fallback = useCallback(
    (why: string) => {
      tell({ event: "fallback", message: why });
      resumeAt.current = player.current?.currentTime ?? 0;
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
  // The element may be held paused by a stall or a skip; what counts is what the viewer wants.
  const wanted = useEffectEvent(() => !attached.current || !localPaused || player.current?.paused === false);
  // Attach the chosen source to the one <video>; re-run when the plan or the
  // audio track changes, resuming where playback was.
  useEffect(() => {
    const v = video.current;
    if (!el || !v || casting || source.mode === "unplayable" || source.mode === "indexing") return;
    const at = resumeAt.current;
    const wasPlaying = wanted();
    attached.current = true;
    const trace = traceparent();
    attempt.current = { trace, source: source.mode, began: performance.now(), framed: false };
    tell({ event: "start", position: at, video: file.video?.codec, audio: file.audio[audioIdx]?.codec });
    console.debug(`[player] ${source.mode}${source.mode === "hls" && source.aac ? " (audio → AAC)" : ""}`);
    const watchdog =
      source.mode === "direct"
        ? setTimeout(() => {
            if (!attempt.current?.framed && v.readyState < HTMLMediaElement.HAVE_CURRENT_DATA)
              fallback("no frame after 6s");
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
        if (interrupted(f)) return;
        setPaused(true);
        if (f.cause instanceof DOMException && f.cause.name === "NotAllowedError") setHalt({ kind: "blocked" });
      });
    return () => {
      clearTimeout(watchdog);
      release();
      seeks.reset();
      engine.current?.destroy();
      engine.current = undefined;
      attempt.current = undefined;
    };
  }, [el, source, audioIdx, imdbId, file, fallback, casting, tell, fail, hold, release, seeks, viewer]);

  // When the TV stops, local playback picks up from where the TV was — or,
  // if it never got the file, from where this page was.
  const castTime = useRef(0);
  useEffect(() => {
    if (mirroring) castTime.current = cast.time;
  }, [mirroring, cast.time]);
  const castFrom = useEffectEvent(here);
  useEffect(() => {
    if (!casting) return;
    castTime.current = castFrom();
    player.current?.pause();
    return () => {
      resumeAt.current = castTime.current;
      attached.current = false;
      setTime(castTime.current);
    };
  }, [casting]);

  // Straight there, in place of any skip under way.
  const seek = (t: number) => {
    skipping.drop();
    land(Math.min(Math.max(0, t), duration || t, reach));
  };

  const intro = introAt(file.skips, place);
  const credits = creditsAt(file.skips, place);
  const [ended, setEnded] = useState(false);
  // Cancel hides the offer until the next file; `place` alone decides when it shows.
  const [declined, setDeclined] = useState(false);
  const offer = next !== undefined && !declined && (ended || credits !== undefined);
  const decline = () => {
    setDeclined(true);
    letGo();
  };
  // Another episode, on the TV when that is where this one plays.
  const onDevice = casting ? (cast.session?.device ?? cast.starting?.id) : undefined;
  const playNext = () => next?.play(onDevice);
  const toggle = () => {
    if (casting) return cast.playing ? cast.pause() : cast.play();
    const v = player.current;
    if (!v) return;
    // The button leaves with the pause; whoever pressed it from the keyboard stays on the bar.
    const inMiddle = shell.current && zoneOf(shell.current) === "center";
    if (seeks.held()) {
      seeks.resume(localPaused);
      setPaused(!localPaused);
    } else if (!v.paused || hold.current !== undefined) {
      release();
      // Held by a stall it is paused already, and says nothing.
      setPaused(true);
      v.pause();
    } else void attemptAsync("player", v.play());
    if (localPaused) flashPlay(Date.now());
    setPausing(!localPaused);
    if (inMiddle) soon(() => focusOn(shell.current, "scrub"));
  };
  const setVol = (n: number) => {
    useCarry.setState({ volume: Math.round(Math.min(1, Math.max(0, n)) * 100) / 100, muted: false });
    openVolume(true);
  };
  const mute = () => {
    useCarry.setState({ muted: !muted });
    openVolume(true);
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
  }, [el, volume, muted]);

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
    time: place,
    duration,
    paused,
    actions: {
      toggle,
      skip: skipping.by,
      seek,
      next: next ? playNext : undefined,
      pip: (why) => pipOpens(why, autoPip) && pip.enter(why),
    },
  });

  // Without the corner, closing the remote stops the TV too, which stays
  // connected for the next cast.
  useProgress({
    imdbId,
    file,
    time: place,
    paused,
    duration,
    ended,
    at: () => (casting ? place : attached.current ? here() : undefined),
    last: () => (skippingByKey ? time : casting ? place : here()),
    trace: () => attempt.current?.trace,
    onProgress,
    // The desktop shell never has the corner, so there the TV plays on.
    onLeave: () => !keep && !mpv && cast.leave(),
  });

  const preparing = source.mode === "indexing" && halt?.kind !== "failed";
  const blocked = halt?.kind === "blocked" && paused;
  // What failed here is no concern of the TV's.
  const unplayable =
    halt?.kind === "failed" && !casting
      ? halt.reason
      : source.mode === "unplayable"
        ? source.reason
        : indexing?.state === "failed"
          ? indexing.error
            ? msg.indexing_failed_with({ error: indexing.error })
            : msg.indexing_failed()
          : undefined;
  const shown = !unplayable && !preparing;

  const away = !casting && idle && !paused && panel === undefined;
  const raised = !away || skippingByKey;
  const styling = panel === "subtitles" && tab === "style";
  const tv = cast.session && cast.device ? { device: cast.device, set: cast.subtitles } : undefined;
  const look = useSubtitleStyle(file, subs.hdr, tv);
  const offers = {
    episodes: (seasons?.length ?? 0) > 0,
    audio: file.audio.length > 1 && !casting,
    subtitles: file.subtitles.length > 0 && remote.state !== "connected",
    playOn: cast.devices.length > 0 || remote.state !== "none" || casting,
    keys: true,
  };

  useMpv({
    mpv,
    media: shellMedia,
    imdbId,
    file,
    active: !casting,
    attempt: source,
    audioIdx,
    volume,
    muted,
    subs,
    style: look.style,
    floor: raised ? CONTROLS_H : 0,
    panel: panel !== undefined,
    lines: !skippingByKey,
    viewer,
    start: () => ({ at: resumeAt.current, paused: !wanted() }),
    opening: (trace, asPaused) => {
      attached.current = true;
      setDrawn(false);
      // mpv says nothing of a pause that does not change, so this is said here;
      // a skip begun before there was a file takes it up too.
      setPaused(asPaused);
      seeks.resume(!asPaused);
      attempt.current = { trace, source: "direct", began: performance.now(), framed: false };
      const position = resumeAt.current;
      tell({ event: "start", position, video: file.video?.codec, audio: file.audio[audioIdx]?.codec });
    },
    closed: () => {
      seeks.reset();
      attempt.current = undefined;
    },
    onFront: setFront,
    onEvent: (e, news) => {
      const a = attempt.current;
      if (e.kind === "file-loaded") {
        setOpened(true);
        // It opened playing; a skip begun meanwhile holds it.
        if (seeks.held()) shellMedia?.pause();
        else setPaused(shellMedia?.paused ?? false);
        wake();
        // Asked for before there was anything to seek in.
        seeks.pump();
      }
      if (e.kind === "playback-restart") {
        setDrawn(true);
        if (a && !a.framed) {
          attempt.current = { ...a, framed: true };
          tell({ event: "first_frame", ms: Math.round(performance.now() - a.began) });
        }
        seeks.landed();
      }
      if (news.time !== undefined && !seeks.busy() && !seeks.held()) setTime(news.time);
      if (news.duration !== undefined) setMpvDuration(news.duration);
      if (news.buffered !== undefined) setBuffered(news.buffered);
      if (news.waiting !== undefined) setWaiting(news.waiting || seeks.busy());
      if (news.ended !== undefined) setEnded(news.ended);
      // Held for a skip it is not paused, whatever mpv says.
      if (news.paused !== undefined && !seeks.held()) {
        setPaused(news.paused);
        if (!news.paused) {
          setHalt(undefined);
          if (localPaused) wake();
        }
      }
      if (news.error !== undefined) fail(news.error || msg.playback_failed());
    },
  });
  const line = useMpvLine(mpv, styling || sizing === true);
  const showing = mpv ? line : subs.showing;

  // Opening moves focus into the panel, and closing puts it back where it was:
  // nowhere, when a pointer or a plain key opened it.
  const opener = useRef<Element | null>(null);
  const togglePanel = (name: PanelName) => {
    if (panel === name) return closePanel();
    if (!offers[name] || !shown) return;
    skipping.settle();
    if (panel === undefined) opener.current = page.current?.ownerDocument.activeElement ?? null;
    setPanel(name);
    setTab("tracks");
    soon(() => enterPanel(shell.current));
  };
  const closePanel = () => {
    const back = opener.current;
    setPanel(undefined);
    wake();
    soon(() => (back instanceof HTMLElement && shell.current?.contains(back) ? back : page.current)?.focus());
  };
  const letGo = () => page.current?.focus();

  const resize = (by: 1 | -1) => {
    if (file.subtitles.length === 0) return;
    subs.turnOn();
    look.set({ ...look.style, size: stepped(SUBTITLE_SIZES, look.style.size, by) });
    showSize(true);
  };
  const frame = (by: 1 | -1) => !casting && localPaused && seek(place + by / 24);

  // Escape is the browser's in full screen, and only leaving says it was pressed.
  const leftFull = useEffectEvent(() => skippingByKey && skipping.cancel());
  useEffect(() => {
    if (!fullscreen.full) leftFull();
  }, [fullscreen.full]);

  // What each of the player's shortcuts does here, and only those that do
  // something: the rest are left to the page. In a corner the player is a
  // picture with a few keys.
  type Pressed = KeyboardEvent | React.KeyboardEvent;
  const actions = (e: Pressed): Partial<Record<ShortcutId, () => void>> => ({
    "player.play": toggle,
    "player.skip": () => skipping.key({ repeat: e.repeat }, /^(j|ArrowLeft)$/i.test(e.key) ? -1 : 1),
    "player.tenth": () => (wake(), seek((duration * Number(e.key)) / 10)),
    "player.frame": () => frame(e.key === "," ? -1 : 1),
    "player.intro": intro?.end === undefined ? undefined : () => seek(intro.end ?? place),
    "player.next": next && playNext,
    "player.pip": pip.toggle,
    "player.mini": windowed ? undefined : mini ? onExpand : keep ? onClose : undefined,
    "player.close": corner
      ? windowed
        ? pip.leave
        : onDismiss
      : () => (document.fullscreenElement ? void document.exitFullscreen() : onClose()),
    ...(!casting && {
      "player.volume": () => (wake(), setVol(volume + (e.key === "ArrowUp" ? 0.05 : -0.05))),
      "player.mute": () => (wake(), mute()),
      "player.full": () => (skipping.settle(), fullscreen.toggle()),
    }),
    ...(!corner && {
      "player.episodes": () => togglePanel("episodes"),
      "player.subtitles": () => togglePanel("subtitles"),
      "player.audio": () => togglePanel("audio"),
      "player.playOn": () => togglePanel("playOn"),
      "player.help": () => togglePanel("keys"),
      "player.subtitlesOnOff": subs.toggle,
      "player.subtitleSize": () => resize(e.key === "-" ? -1 : 1),
      "player.left": () => (wake(), useCarry.setState((c) => ({ left: !c.left }))),
    }),
  });

  // Moving about, before any shortcut: true when the key was that. Nothing has
  // focus until Tab gives it to a control; then the arrows move between them
  // the way a remote does, and Escape lets go.
  const onMove = (e: Pressed): boolean => {
    const at = shell.current;
    if (!at) return false;
    const zone = zoneOf(at);
    if (e.key === "Tab") {
      wake();
      // Hidden controls cannot take focus, and Safari's Tab passes buttons by: the way in is ours.
      if (panel || (zone && up)) return false;
      if (!shown) return false;
      if (up) return focusOn(at, "play");
      soon(() => focusOn(at, "play"));
      return true;
    }
    if (e.key === "Escape") {
      if (panel) return (closePanel(), true);
      if (skip) return (skipping.cancel(), true);
      if (offer && zone !== "controls" && zone !== "scrub") return (decline(), true);
      if (zone) return (letGo(), true);
      return false;
    }
    if (e.key === "Enter") {
      if (skippingByKey) return (skipping.settle(), true);
      return zone === "scrub" && (toggle(), true);
    }
    if (e.key === "Home" || e.key === "End") {
      if (zone === "panel") return false;
      return (seek(e.key === "Home" ? 0 : duration - 1), true);
    }
    const by = e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 1;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      if (zone !== "controls" && zone !== "chips") return zone === "panel";
      wake();
      return (moveAcross(at, by), true);
    }
    if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return false;
    if (panel) return (moveRow(at, by), true);
    if (!zone) return false;
    wake();
    if (isOn(at, "volume")) return (setVol(volume - by * 0.05), true);
    // Bottom to top: the row, the bar, what is in the middle, the way out.
    const middle = ["chip", "center"];
    if (zone === "controls") return (by < 0 && focusOn(at, "scrub"), true);
    if (zone === "scrub") return (by < 0 ? focusOn(at, ...middle, "close") : focusOn(at, "play"), true);
    if (zone === "top") return (by > 0 && focusOn(at, ...middle, "scrub"), true);
    return (focusOn(at, by < 0 ? "close" : "scrub"), true);
  };

  const onKey = (e: Pressed) => {
    if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (!corner && onMove(e)) return e.preventDefault();
    const zone = shell.current ? zoneOf(shell.current) : undefined;
    // A focused control's own keys; in a panel, everything but the letters.
    if (zone === "panel" && !/^[a-z?]$/i.test(e.key)) return;
    if (e.key === " " && zone !== undefined && zone !== "scrub") return;
    const id = playerShortcut(e);
    const run = id && actions(e)[id];
    if (!run) return;
    e.preventDefault();
    // Out of the corner the document listens by the time this gets there, and would do it again.
    e.stopPropagation();
    if (!e.repeat || REPEATS.includes(id)) run();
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

  // A click beside an open panel is for the panel.
  const onPicture = () => (panel && !corner ? closePanel() : toggle());
  // A fresh plan re-attaches from where playback stopped, as if opened anew.
  const retry = () => {
    resumeAt.current = time;
    attached.current = false;
    setHalt(undefined);
    setSource(planFor(audioIdx));
  };
  // A control that is no longer there cannot keep focus.
  const hidden = useEffectEvent(() => shell.current && zoneOf(shell.current) && letGo());
  useEffect(() => {
    if (away) hidden();
  }, [away]);
  // The element has the file: from here on, not playing is paused rather than starting.
  const started = front !== undefined || opened;
  // mpv draws under the page: index.css clears everything above it while this
  // is set. Not before there is a picture, as what is under it then may be the desktop.
  const throughPage = drawn && !casting && shown;
  const chips = !corner && shown && !panel && !skip;
  const scrubber = {
    imdbId,
    file,
    time,
    buffered: casting ? undefined : buffered,
    available: casting ? undefined : available,
    duration,
    skip,
    onDrag: skipping.drag,
    onDrop: skipping.settle,
  };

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
        onClick={(e) => !corner && e.target === e.currentTarget && onPicture()}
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
            onClick={onPicture}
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
            onClick={onPicture}
            onDoubleClick={fullscreen.toggle}
            onError={onError}
            onPlay={() => {
              setHalt(undefined);
              // A skip or a stall letting go is not the viewer pressing play.
              if (localPaused) wake();
              setPaused(false);
              release();
            }}
            onPause={() => {
              if (!hold.current && !seeks.held()) setPaused(true);
              else if (!localPaused) stillPlaying();
            }}
            onWaiting={(e) => {
              const a = attempt.current;
              if (a?.framed && a.stalled === undefined && !e.currentTarget.seeking)
                attempt.current = { ...a, stalled: performance.now() };
              setWaiting(true);
              stall(e.currentTarget, file.duration);
            }}
            onProgress={(e) => setBuffered(e.currentTarget.currentTime + ahead(e.currentTarget))}
            onDurationChange={(e) => setFront(e.currentTarget.duration)}
            onSeeking={() => {
              // A stall a skip took over from ended there, not when the skip does.
              if (attempt.current) attempt.current = { ...attempt.current, stalled: undefined };
              setWaiting(true);
            }}
            onSeeked={(e) => {
              if (!e.currentTarget.seeking) seeks.landed();
              if (!hold.current && !seeks.busy()) setWaiting(false);
            }}
            onPlaying={() => {
              const a = attempt.current;
              if (a && !a.framed) {
                attempt.current = { ...a, framed: true };
                tell({ event: "first_frame", ms: Math.round(performance.now() - a.began) });
              } else if (a?.stalled !== undefined) {
                attempt.current = { ...a, stalled: undefined };
                const ms = Math.round(performance.now() - a.stalled);
                // Shorter than anyone sees, as every seek in Firefox has one.
                if (ms > 100) tell({ event: "stall", ms });
              }
              setWaiting(false);
              setEnded(false);
            }}
            onCanPlay={() => !hold.current && setWaiting(false)}
            onTimeUpdate={(e) => {
              const t = e.currentTarget.currentTime;
              // A hold pauses the element, which fires timeupdate before the
              // resume seek has happened: the position would read 0.
              // A seek on its way has the clock until it lands.
              if (attempt.current?.framed && !hold.current && !seeks.busy() && !seeks.held()) setTime(t);
              setBuffered(t + ahead(e.currentTarget));
              subs.tick();
            }}
            // The browser's own controls, in its floating window, have these too.
            onVolumeChange={(e) => useCarry.setState({ volume: e.currentTarget.volume, muted: e.currentTarget.muted })}
            onLoadedMetadata={(e) => {
              // hls.js starts where told; direct play and Safari's native HLS need the seek.
              if (resumeAt.current > 0 && !e.currentTarget.src.startsWith("blob:"))
                e.currentTarget.currentTime = resumeAt.current;
              // Asked for before there was anything to seek in.
              seeks.pump();
            }}
            onEnded={() => {
              setPaused(true);
              setEnded(true);
            }}
          />
        )}

        {late && !corner && !casting && (
          <Standin
            imdbId={imdbId}
            file={file}
            at={time}
            className="pointer-events-none absolute inset-0 m-auto aspect-video w-[min(100%,100dvh*var(--aspect-video))]"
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
            waiting={waiting && !skip}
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
            item={item}
            title={title}
            label={label}
            cast={cast}
            scrubber={scrubber}
            time={time}
            duration={duration}
            paused={paused}
            onSeek={seek}
            onSkip={skipping.by}
            onToggle={toggle}
            next={next}
            onNext={playNext}
            panel={panel}
            onPanel={togglePanel}
            offers={offers}
            subtitled={subs.sub !== undefined}
          />
        )}

        {!corner && !casting && shown && !panel && (blocked || (paused && started)) && (
          <BigPlay time={time} pausing={pausing} onPlay={toggle} />
        )}

        <PlayFlash flash={!casting && !corner && !paused ? flash : undefined} />

        {!corner && !casting && <Shades top={!away} bottom={raised && shown} />}

        {shown && (!mini || windowed) && (
          <canvas
            ref={canvas}
            aria-hidden
            data-hdr={subs.hdr ? "" : undefined}
            data-panel={panel ? "" : undefined}
            className={cn(
              "subtitles cue-bitmaps pointer-events-none absolute inset-0 h-full w-full",
              // The line under a moving picture is the one being left; the TV draws its own.
              skippingByKey && "invisible",
              onTv && "hidden",
            )}
          />
        )}
        {shown && (!mini || windowed) && (
          <div
            data-hdr={subs.hdr ? "" : undefined}
            data-raised={raised && !corner ? "" : undefined}
            data-chips={chips && (intro || offer) ? "" : undefined}
            data-panel={panel ? "" : undefined}
            className={cn(
              "cues pointer-events-none absolute text-center",
              skippingByKey && "invisible",
              onTv && "hidden",
            )}
          >
            <div ref={overlay} aria-live="off" data-hdr={subs.hdr ? "" : undefined} className="subtitles" />
            {(styling || sizing) && !showing && (
              <div aria-hidden data-hdr={subs.hdr ? "" : undefined} className="subtitles">
                <div>{msg.subtitle_sample()}</div>
              </div>
            )}
            {sizing && (
              <output className="mt-1.5 inline-block rounded-sm bg-scrim/65 px-1.5 text-meta font-medium tabular-nums">
                {percent(look.style.size)}
              </output>
            )}
          </div>
        )}

        {!corner && !casting && remote.state !== "none" && remote.state !== "available" && (
          <OnTv connected={remote.state === "connected"} />
        )}

        {!corner && waiting && !casting && shown && !skip && !(paused && started) && !blocked && (
          <Buffering downloading={downloading} />
        )}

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
            scrubbing={skippingByKey}
            scrubber={scrubber}
            time={time}
            duration={duration}
            downloading={downloading}
            paused={paused}
            onToggle={toggle}
            next={next}
            onNext={playNext}
            sound={{ volume, muted, open: volumeOpen === true, onVolume: setVol, onMute: mute }}
            onSeek={seek}
            panel={panel}
            onPanel={togglePanel}
            offers={offers}
            subtitled={subs.sub !== undefined}
            pip={pip.can ? () => pip.enter() : undefined}
            full={fullscreen.full}
            onFullscreen={fullscreen.toggle}
          />
        )}

        {/* After the controls, so it sits above their gradient, not under it. */}
        {chips && (intro || offer) && (
          <div
            data-zone="chips"
            onMouseDown={keepFocus}
            className={cn(
              "absolute right-5 flex flex-col items-end gap-2 transition-[bottom] duration-(--duration-slow) ease-(--ease-out)",
              away ? "bottom-10" : "bottom-23",
            )}
          >
            {intro?.end !== undefined && !offer && <SkipIntro onSkip={() => seek(intro.end ?? time)} />}
            {offer && next && (
              <NextUp
                key={String(ended)}
                seasonLeft={next.seasonLeft}
                seconds={ended ? 5 : credits?.confirmed ? 10 : undefined}
                paused={paused && !ended}
                dismiss={ended ? msg.cancel() : msg.watch_credits()}
                onPlay={playNext}
                onCancel={decline}
              />
            )}
          </div>
        )}

        <AnimatePresence>
          {!corner && panel === "subtitles" && (
            <SubtitlePanel
              key="subtitles"
              file={file}
              subs={subs}
              look={look}
              tab={tab}
              onTab={setTab}
              onLeave={() => shell.current && moveRow(shell.current, -1)}
            />
          )}
          {!corner && panel === "audio" && (
            <AudioPanel
              key="audio"
              file={file}
              audioIdx={audioIdx}
              onPick={(i) => {
                if (i === audioIdx) return;
                resumeAt.current = place;
                setAudioIdx(i);
                setSource(planFor(i));
                pickedAudio(imdbId, file, i);
              }}
            />
          )}
          {!corner && panel === "episodes" && seasons && (
            <EpisodesPanel
              key="episodes"
              seasons={seasons}
              playing={file.key}
              progress={duration ? place / duration : 0}
              marks={marks}
              playable={playable}
              onPlay={(key) => (key === file.key ? closePanel() : onEpisode(key, onDevice))}
            />
          )}
          {!corner && panel === "playOn" && (
            <PlayOnPanel key="playOn" cast={cast} remote={remote} onDone={closePanel} />
          )}
          {!corner && panel === "keys" && <KeysPanel key="keys" />}
        </AnimatePresence>
      </div>
    </main>
  );
};
