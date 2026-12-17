// The light build: no alternate audio, subtitles or DRM, none of which the
// daemon's playlists carry — audio is switched by loading another playlist.
import Hls from "hls.js/light";

// Apple's WebKit (Safari, iOS) plays HLS natively, which is also what AirPlay
// needs; the rest go through hls.js on MediaSource. Chrome claims native HLS
// too, but reads a growing (EVENT) playlist once: a file still downloading
// would stop where it was when it started, and its end would count as the
// episode's. Either way the <video> owns seeking.
export const native = () =>
  document.createElement("video").canPlayType("application/vnd.apple.mpegurl") !== "" &&
  (!Hls.isSupported() || "WebKitPlaybackTargetAvailabilityEvent" in window);

// Buffer bounds match what the daemon can sustain: ffmpeg blocks on the pipe
// while the page is not asking, and played media is dropped so a film does
// not accumulate in memory.
const AHEAD = 90;
const KEEP = 60;

export const feed = (
  v: HTMLVideoElement,
  o: { url: string; start: number; onError: (message: string) => void },
): { destroy: () => void } => {
  if (native()) {
    v.src = o.url;
    return {
      destroy: () => {
        v.removeAttribute("src");
        v.load();
      },
    };
  }
  // An explicit start: the playlist of a file still downloading has no
  // ENDLIST yet, which hls.js otherwise takes for a live stream and joins at
  // the edge.
  const hls = new Hls({
    startPosition: o.start,
    maxBufferLength: AHEAD,
    maxMaxBufferLength: AHEAD,
    backBufferLength: KEEP,
  });
  // Cues are drawn by the page, not the browser.
  hls.subtitleDisplay = false;
  hls.on(Hls.Events.ERROR, (_, data) => {
    console.debug("[hls]", data.fatal ? "fatal" : "recoverable", data.type, data.details);
    if (data.fatal) o.onError(`${data.type}: ${data.details}`);
  });
  hls.loadSource(o.url);
  hls.attachMedia(v);
  return { destroy: () => hls.destroy() };
};
