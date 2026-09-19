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
import type { PlayerData } from "chromecast-caf-receiver/cast.framework.ui";
import { ui } from "./ui";

// skoop's own channel next to the media namespace: the receiver reports
// what the TV can decode, the daemon steers subtitles.
const NS = "urn:x-cast:skoop";

// What the daemon puts in LOAD.customData and in `subtitles` messages.
type Track = { url: string; codec?: string; embedded: boolean };
type Subtitles = {
  track?: Track | null;
  offset?: number;
  // The viewer's SDR and HDR preferences, over the matching defaults.
  style?: Partial<SubtitleStyle>;
  styleHdr?: Partial<SubtitleStyle>;
  hdr?: boolean;
};

const context = cast.framework.CastReceiverContext.getInstance();
const player = context.getPlayerManager();

// Codec names as ffmpeg (and skoop's probe) spell them → what canDisplayType asks.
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
  track?: Track;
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
  applySubtitles(hdr ? { ...DEFAULT_SUBTITLES_HDR, ...state.styleHdr } : { ...DEFAULT_SUBTITLES, ...state.style }, "subtitle", false);
  for (const el of [overlay, canvas]) el?.toggleAttribute("data-hdr", hdr);
};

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
  if (canvas instanceof HTMLCanvasElement) paint(canvas, active);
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
  }
  if (s.offset !== undefined) state.offset = s.offset;
  if (s.style !== undefined) state.style = subtitleStyle(s.style);
  if (s.styleHdr !== undefined) state.styleHdr = subtitleStyle(s.styleHdr);
  if (s.hdr !== undefined) state.hdr = s.hdr;
  restyle();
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

player.setMessageInterceptor(cast.framework.messages.MessageType.LOAD, (request) => {
  const s = asSubtitles(request.customData);
  subtitles(s ?? { track: null });
  // The master playlist carries WebVTT renditions for players that draw
  // their own; here the page does, so none of them is switched on.
  return { ...request, activeTrackIds: [] };
});
player.addEventListener(cast.framework.events.EventType.TIME_UPDATE, tick);
player.addEventListener(cast.framework.events.EventType.SEEKED, tick);
player.addEventListener(cast.framework.events.EventType.MEDIA_FINISHED, () => render([]));
// The media channel only says IDLE/ERROR; the sender gets the code (cast.framework.events.DetailedErrorCode).
player.addEventListener(cast.framework.events.EventType.ERROR, (e) =>
  context.sendCustomMessage(NS, undefined, { type: "error", code: e.detailedErrorCode, reason: e.reason }),
);
// Fine-grained enough for cue edges; TIME_UPDATE alone lands every 250 ms or so.
setInterval(tick, 100);
new ResizeObserver(() => {
  state.shown = "";
  tick();
}).observe(document.body);

// What a TV remote does to a Web Receiver is undocumented: Google says only
// media messages arrive, so the raw traffic is reported until it's known.
const probe = (what: string, detail: unknown) =>
  context.sendCustomMessage(NS, undefined, { type: "probe", what, detail });
for (const t of [
  cast.framework.messages.MessageType.EDIT_TRACKS_INFO,
  cast.framework.messages.MessageType.SEEK,
  cast.framework.messages.MessageType.PAUSE,
  cast.framework.messages.MessageType.PLAY,
  cast.framework.messages.MessageType.USER_ACTION,
  cast.framework.messages.MessageType.QUEUE_UPDATE,
  cast.framework.messages.MessageType.SET_PLAYBACK_RATE,
]) {
  player.setMessageInterceptor(t, (request) => {
    probe(t, request);
    return request;
  });
}
document.addEventListener("keydown", (e) => probe("keydown", { key: e.key, code: e.code, keyCode: e.keyCode }));

context.addCustomMessageListener(NS, (event) => {
  const data: unknown = event.data;
  const s = asSubtitles(data);
  if (s && typeof data === "object" && data !== null && "type" in data && data.type === "subtitles") subtitles(s);
});
context.addEventListener(cast.framework.system.EventType.SENDER_CONNECTED, (event) => {
  if ("senderId" in event && typeof event.senderId === "string") context.sendCustomMessage(NS, event.senderId, caps());
  probe("device", {
    capabilities: context.getDeviceCapabilities(),
    // In the SDK reference, not yet in @types/chromecast-caf-receiver.
    info: (context as unknown as { getDeviceInformation?: () => unknown }).getDeviceInformation?.(),
    commands: player.getSupportedMediaCommands(),
    ua: navigator.userAgent,
  });
});

const data: Partial<PlayerData> = {};
ui(new cast.framework.ui.PlayerDataBinder(data), data);

const video = document.getElementById("video");
context.start({
  customNamespaces: { [NS]: cast.framework.system.MessageType.JSON },
  // Our own <video> under our own chrome, instead of <cast-media-player>.
  mediaElement: video instanceof HTMLVideoElement ? video : undefined,
  // Nothing loaded for five minutes and the TV goes back to its ambient screen.
  disableIdleTimeout: false,
});
