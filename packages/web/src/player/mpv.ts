import type { SubtitleStyle } from "@skoop/subtitles";
import { type Mpv, type MpvEvent, type MpvPatch, mpvPatch } from "@/player/native";

// A pause of our own comes back as an event a moment later, by when the page
// may have asked for the opposite.
const ECHO_MS = 250;

// mpv the way the seeker (seeker.ts) and the player see a <video>. What was
// asked for counts at once, as on an element; `hear` takes mpv's events, keeps
// this in step and returns what is news to the page.
export const mpvMedia = (mpv: Mpv) => {
  const s = { time: 0, paused: true, open: false, failed: false, seeking: false, ended: false, asked: 0 };
  const go = (t: number) => {
    Object.assign(s, { time: t, seeking: true, ended: false });
    mpv.command(["seek", String(t), "absolute+exact"]);
  };
  const pause = (paused: boolean) => {
    Object.assign(s, { paused, asked: Date.now() });
    mpv.set("pause", paused ? "yes" : "no");
  };
  return {
    get currentTime() {
      return s.time;
    },
    set currentTime(t: number) {
      go(t);
    },
    get paused() {
      return s.paused;
    },
    get readyState() {
      return s.open ? 4 : 0;
    },
    get seeking() {
      return s.seeking;
    },
    pause: () => pause(true),
    // At the end mpv stays there, paused; a <video> starts over.
    play: () => {
      if (s.ended) go(0);
      pause(false);
      return Promise.resolve();
    },
    // Another file is on its way; it starts at `at`.
    load: (at: number, paused: boolean) => {
      Object.assign(s, {
        time: at,
        paused,
        open: false,
        failed: false,
        seeking: false,
        ended: false,
        asked: Date.now(),
      });
    },
    hear: (e: MpvEvent): MpvPatch => {
      const { time, paused, ...news } = mpvPatch(e);
      if (e.kind === "file-loaded") s.open = true;
      if (e.kind === "playback-restart") s.seeking = false;
      if (news.ended !== undefined) s.ended = news.ended;
      if (news.error !== undefined) Object.assign(s, { open: false, failed: true });
      // It pauses itself there, however short ago it was asked to play.
      if (news.ended) {
        s.paused = true;
        return { ...news, paused: true };
      }
      // From before the seek, or from the file before this one.
      if (time !== undefined && (s.seeking || !s.open)) return news;
      if (time !== undefined) s.time = time;
      if (paused === undefined) return { ...news, ...(time === undefined ? {} : { time }) };
      // A file that would not open leaves its own pause behind: that is mpv tidying up, not playback.
      if (s.failed || (paused !== s.paused && Date.now() - s.asked < ECHO_MS)) return news;
      s.paused = paused;
      return { ...news, paused };
    },
  };
};
export type MpvMedia = ReturnType<typeof mpvMedia>;

// What a file still downloading can play: its HLS playlist lists the segments
// whose bytes are here, and ends once all are, which is undefined.
export const downloadFront = (playlist: string) =>
  playlist.includes("#EXT-X-ENDLIST")
    ? undefined
    : [...playlist.matchAll(/#EXTINF:([\d.]+)/g)].reduce((sum, [, s]) => sum + Number(s), 0);

// ---- subtitles --------------------------------------------------------------

// mpv measures subtitles in units of a window 720 high, and a font by its whole
// line where CSS goes by the em.
const UNITS = 720;
const LINE_PER_EM = 1.2;
const alpha = (a: number) =>
  Math.round(a * 255)
    .toString(16)
    .padStart(2, "0");
const black = (a: number) => `#${alpha(a)}000000`;

// The style as mpv's sub-* properties, matched against subtitles.css: a line is
// as large, as high and as dark as in a browser window of this size. Size and
// height move styled (ASS) and image subtitles too, the rest only plain text,
// as mpv leaves a track's own look alone. `floor`: pixels of the bottom under
// the controls; `aside`: pixels of the right under a panel.
export const subtitleProps = (
  s: SubtitleStyle,
  window: { width: number; height: number },
  floor = 0,
  aside = 0,
): Record<string, string> => {
  const { width, height } = window;
  const unit = UNITS / height;
  const font = Math.min(60, Math.max(15, Math.min(width, height) * 0.036 + 4));
  const lowest = height * 0.06;
  const lift = s.height * 0.05 * Math.min(height, (width * 9) / 16);
  const up = Math.max(lift, floor - lowest);
  const boxed = s.background !== "none";
  const soft = s.edge === "shadow"; // token-exempt: an edge style, not a class
  // mpv's margins are the same on both sides; where that leaves no room between them, lines start at the left.
  const between = width - 2 * aside >= 300;
  const n = (x: number) => String(Math.round(x * 100) / 100);
  return {
    "sub-font-size": n(font * LINE_PER_EM * unit),
    "sub-scale": n(s.size),
    "sub-margin-y": n(Math.round(lowest * unit) + 4),
    "sub-pos": n(100 - (up / height) * 100),
    "sub-margin-x": n(Math.round((aside && between ? aside : width * 0.05) * unit)),
    "sub-align-x": aside && !between ? "left" : "center",
    "sub-color": `#${alpha(s.opacity)}${s.color.slice(1)}`.toUpperCase(),
    "sub-outline-color": black(s.opacity * (soft ? 0.75 : 1)),
    "sub-outline-size": s.edge === "outline" ? "1.5" : soft ? "0.6" : "0",
    "sub-blur": soft && !boxed ? "0.8" : "0",
    "sub-border-style": boxed ? "background-box" : "outline-and-shadow",
    // In a box these are the box and the room round the words, else the shadow.
    "sub-back-color": black(s.opacity * (s.background === "solid" ? 1 : boxed ? 0.6 : 0.7)),
    "sub-shadow-offset": boxed ? "5" : soft ? "1" : "0",
  };
};
