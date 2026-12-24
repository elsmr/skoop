import {
  applySubtitles,
  type Bitmap,
  DEFAULT_SUBTITLES,
  DEFAULT_SUBTITLES_HDR,
  paint,
  parseSup,
  parseVtt,
  PGS,
  type SubtitleStyle,
  subtitleStyle,
} from "@skoop/subtitles";
import type { ReceiverSubtitles, ReceiverTrack } from "@skoop/contract";
import type { PlayerData } from "chromecast-caf-receiver/cast.framework.ui";
import { ui } from "./ui";

// Skoop's own channel next to the media namespace: the receiver reports
// what the TV can decode, the daemon steers subtitles.
const NS = "urn:x-cast:skoop";

// The daemon's ReceiverSubtitles, with the style keys this receiver knows.
type Subtitles = Omit<ReceiverSubtitles, "style" | "styleHdr"> & {
  style?: Partial<SubtitleStyle>;
  styleHdr?: Partial<SubtitleStyle>;
};

const context = cast.framework.CastReceiverContext.getInstance();
const player = context.getPlayerManager();

// Codec names as ffmpeg (and Skoop's probe) spell them → what canDisplayType asks.
const CODECS: Record<string, [mime: string, codecs: string]> = {
  h264: ["video/mp4", "avc1.640028"],
  hevc: ["video/mp4", "hvc1.1.6.L153.B0"],
  av1: ["video/mp4", "av01.0.08M.08"],
  vp9: ["video/webm", "vp09.00.10.08"],
  aac: ["audio/mp4", "mp4a.40.2"],
  ac3: ["audio/mp4", "ac-3"],
  eac3: ["audio/mp4", "ec-3"],
  dts: ["audio/mp4", "dtsc"],
  truehd: ["audio/mp4", "mlpa"],
  opus: ["audio/mp4", "opus"],
  flac: ["audio/mp4", "flac"],
  mp3: ["audio/mpeg", ""],
};
const caps = () => ({
  type: "caps",
  codecs: Object.entries(CODECS)
    .filter(([, [mime, codecs]]) => context.canDisplayType(mime, codecs || undefined))
    .map(([name]) => name),
  hdr: hdrScreen,
});

// ---- cues -----------------------------------------------------------------

type Cue = { start: number; end: number; text?: string; bitmap?: Bitmap };
// An embedded track is fetched in windows as playback approaches them: the
// daemon reads only that stretch of the file.
const WINDOW = 600;

const overlay = document.getElementById("cues");
const canvas = document.getElementById("bitmaps");
// The `dynamic-range` media query is Chrome 98; the TV's browser is older,
// so "shows HDR" is whether it decodes 4K HDR10, the same answer the caps carry.
const hdrScreen = context.canDisplayType("video/mp4", "hvc1.2.4.L153.B0", 3840, 2160);

const state: {
  track?: ReceiverTrack;
  cues: Cue[];
  windows: Set<number>;
  offset: number;
  style: Partial<SubtitleStyle>;
  styleHdr: Partial<SubtitleStyle>;
  hdr: boolean;
  shown: string;
} = { cues: [], windows: new Set(), offset: 0, style: {}, styleHdr: {}, hdr: false, shown: "" };

const restyle = () => {
  const hdr = state.hdr && hdrScreen;
  applySubtitles(
    hdr ? { ...DEFAULT_SUBTITLES_HDR, ...state.styleHdr } : { ...DEFAULT_SUBTITLES, ...state.style },
    // The set subtitles.css reads while data-hdr is on.
    hdr ? "subtitle-hdr" : "subtitle",
    false,
  );
  for (const el of [overlay, canvas]) el?.toggleAttribute("data-hdr", hdr);
};

// What the bottom bar covers while it shows; style.css lifts the text cues by as much.
const chromeHeight = () =>
  document.body.hasAttribute("data-idle") ? 0 : 6 * parseFloat(getComputedStyle(document.documentElement).fontSize);

const html = (text: string) => new VTTCue(0, 1, text).getCueAsHTML();

const render = (active: Cue[]) => {
  const key = active.map((c) => `${c.start}|${c.end}`).join(",");
  if (key === state.shown) return;
  state.shown = key;
  overlay?.replaceChildren(
    ...active
      .filter((c) => c.text !== undefined)
      .map((c) => {
        const line = document.createElement("div");
        line.append(html(c.text ?? ""));
        return line;
      }),
  );
  if (canvas instanceof HTMLCanvasElement) paint(canvas, active, chromeHeight());
};

const tick = () => {
  const t = player.getCurrentTimeSec() - state.offset;
  if (state.track?.embedded) {
    const n = Math.floor(Math.max(0, t) / WINDOW);
    fetchWindow(n);
    if (t % WINDOW > WINDOW * 0.75) fetchWindow(n + 1);
  }
  render(state.cues.filter((c) => c.start <= t && t < c.end));
};

const fetchWindow = (n: number) => {
  const track = state.track;
  if (!track || state.windows.has(n)) return;
  state.windows.add(n);
  const url = track.embedded ? `${track.url}&from=${n * WINDOW}&to=${(n + 1) * WINDOW}` : track.url;
  void fetch(url)
    .then((r): Promise<Cue[]> => {
      if (!r.ok) return Promise.resolve([]);
      // Response.bytes() is Chrome 122; the TV has arrayBuffer().
      return track.codec === PGS ? r.arrayBuffer().then((b) => parseSup(new Uint8Array(b))) : r.text().then(parseVtt);
    })
    .then((list) => {
      // A later message may have switched tracks while this was in flight.
      if (state.track !== track) return;
      const seen = new Set(state.cues.map((c) => `${c.start}|${c.end}`));
      state.cues = [...state.cues, ...list.filter((c) => c.end > c.start && !seen.has(`${c.start}|${c.end}`))];
    })
    .catch(() => state.windows.delete(n));
};

const subtitles = (s: Subtitles) => {
  if (s.track !== undefined && s.track?.url !== state.track?.url) {
    state.track = s.track ?? undefined;
    state.cues = [];
    state.windows = new Set();
    state.shown = "";
    if (state.track && !state.track.embedded) fetchWindow(0);
    mark(idOf(state.track?.url));
  }
  if (s.offset !== undefined) state.offset = s.offset;
  if (s.style !== undefined) state.style = subtitleStyle(s.style);
  if (s.styleHdr !== undefined) state.styleHdr = subtitleStyle(s.styleHdr);
  if (s.hdr !== undefined) state.hdr = s.hdr;
  restyle();
  // Bitmap cues take their size and height as they are drawn.
  state.shown = "";
  tick();
};

const asSubtitles = (raw: unknown): Subtitles | undefined => {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r: Record<string, unknown> = { ...raw };
  const t: unknown = r.track;
  const track =
    t === null
      ? null
      : typeof t === "object" && t !== null && "url" in t && typeof t.url === "string"
        ? {
            url: t.url,
            codec: "codec" in t && typeof t.codec === "string" ? t.codec : undefined,
            embedded: "embedded" in t && t.embedded === true,
          }
        : undefined;
  return {
    track,
    offset: typeof r.offset === "number" && Number.isFinite(r.offset) ? r.offset : undefined,
    style: r.style !== undefined ? subtitleStyle(r.style) : undefined,
    styleHdr: r.styleHdr !== undefined ? subtitleStyle(r.styleHdr) : undefined,
    hdr: typeof r.hdr === "boolean" ? r.hdr : undefined,
  };
};

// ---- wiring -----------------------------------------------------------------

// ---- the TV's own CC button ------------------------------------------------

// On Google TV the remote drives a system overlay, not this page; its CC
// button arrives as EDIT_TRACKS_INFO naming the SDK's text tracks, which are
// the master playlist's WebVTT renditions. The rendition URI carries Skoop's
// track id, so a pick is passed to the daemon and comes back as a `subtitles`
// message with the track it should draw. The SDK is kept believing the track
// is active (that is what the overlay shows) while its own drawing is hidden.
const tracks = () => player.getTextTracksManager();
const textTracks = () =>
  tracks()
    .getTracks()
    .filter((t) => t.type === cast.framework.messages.TrackType.TEXT);
const idOf = (url: string | undefined) => url?.match(/\/subs\/([^/?]+)(?:[/?]|$)/)?.[1];
const sdkIdOf = (id: string | undefined) => textTracks().find((t) => idOf(t.trackContentId) === id)?.trackId;
const mark = (id: string | undefined) => {
  // Before PLAYER_LOAD_COMPLETE there are no tracks to mark; the event syncs then.
  try {
    const sdk = sdkIdOf(id);
    tracks().setActiveByIds(sdk === undefined ? [] : [sdk]);
  } catch {}
};
player.setMessageInterceptor(cast.framework.messages.MessageType.EDIT_TRACKS_INFO, (request) => {
  const ids =
    request.activeTrackIds ??
    (request.enableTextTracks === false
      ? []
      : request.enableTextTracks
        ? [sdkIdOf(idOf(state.track?.url)) ?? textTracks()[0]?.trackId].filter((n): n is number => n !== undefined)
        : undefined);
  if (ids === undefined) return request;
  const chosen = textTracks().find((t) => ids.includes(t.trackId));
  context.sendCustomMessage(NS, undefined, { type: "subtitle", id: (chosen && idOf(chosen.trackContentId)) ?? null });
  // oxlint-disable-next-line typescript/no-misused-spread, typescript/no-unsafe-class-instance-assignment -- CAF messages are plain JSON; the class is only their type
  return { ...request, activeTrackIds: ids };
});
player.addEventListener(cast.framework.events.EventType.PLAYER_LOAD_COMPLETE, () => mark(idOf(state.track?.url)));

player.setSupportedMediaCommands(
  cast.framework.messages.Command.PAUSE |
    cast.framework.messages.Command.SEEK |
    cast.framework.messages.Command.STREAM_VOLUME |
    cast.framework.messages.Command.STREAM_MUTE |
    cast.framework.messages.Command.EDIT_TRACKS,
);

player.setMessageInterceptor(cast.framework.messages.MessageType.LOAD, (request) => {
  console.debug("[receiver] load", request.media.contentId, request.customData);
  const s = asSubtitles(request.customData);
  subtitles(s ?? { track: null });
  return request;
});
player.addEventListener(cast.framework.events.EventType.TIME_UPDATE, tick);
player.addEventListener(cast.framework.events.EventType.SEEKED, tick);
player.addEventListener(cast.framework.events.EventType.MEDIA_FINISHED, () => render([]));
// The media channel only says IDLE/ERROR; the sender gets the code (cast.framework.events.DetailedErrorCode).
player.addEventListener(cast.framework.events.EventType.ERROR, (e) => {
  console.debug("[receiver] error", e.detailedErrorCode, e.reason);
  context.sendCustomMessage(NS, undefined, { type: "error", code: e.detailedErrorCode, reason: e.reason });
});
// Fine-grained enough for cue edges; TIME_UPDATE alone lands every 250 ms or so.
setInterval(tick, 100);
const redraw = () => {
  state.shown = "";
  tick();
};
new ResizeObserver(redraw).observe(document.body);
new MutationObserver(redraw).observe(document.body, { attributeFilter: ["data-idle"] });

context.addCustomMessageListener(NS, (event) => {
  const data: unknown = event.data;
  const s = asSubtitles(data);
  if (s && typeof data === "object" && data !== null && "type" in data && data.type === "subtitles") subtitles(s);
});
context.addEventListener(cast.framework.system.EventType.SENDER_CONNECTED, (event) => {
  if ("senderId" in event && typeof event.senderId === "string") context.sendCustomMessage(NS, event.senderId, caps());
});

const data: Partial<PlayerData> = {};
ui(new cast.framework.ui.PlayerDataBinder(data), data);

const video = document.getElementById("video");
// The SDK shows the active WebVTT track through the <video>; the page draws it.
if (video instanceof HTMLVideoElement) {
  const hide = () => {
    for (const t of Array.from(video.textTracks)) if (t.mode === "showing") t.mode = "hidden";
  };
  video.textTracks.addEventListener("change", hide);
  video.textTracks.addEventListener("addtrack", hide);
}
// oxlint-disable-next-line typescript/no-unsafe-class-instance-assignment -- CAF options are plain objects; the class is only their type
context.start({
  customNamespaces: { [NS]: cast.framework.system.MessageType.JSON },
  // Our own <video> under our own chrome, instead of <cast-media-player>.
  mediaElement: video instanceof HTMLVideoElement ? video : undefined,
  // Nothing loaded for five minutes and the TV goes back to its ambient screen.
  disableIdleTimeout: false,
});
