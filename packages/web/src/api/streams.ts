import type { SubtitleTrack } from "@skoop/contract";
import { call, json } from "@/api/http";
import { withToken } from "@/auth/session";

// Where the daemon serves a library file: raw (Range, for download and
// direct play), as an HLS playlist, or one of its subtitles. `viewer` keeps
// two players on one file from sharing an ffmpeg. The cookie authenticates
// requests from this page; the stream URLs also carry the media token, since
// they are handed to AirPlay, Cast and external players, which have no cookie.
export const mediaUrl = {
  // `trace` rides in the URL: a <video> cannot send the header.
  file: (imdbId: string, key: string, o: { download?: boolean; trace?: string } = {}) => {
    const p = new URLSearchParams(o.trace ? { traceparent: o.trace } : {});
    if (o.download) p.set("download", "");
    return withToken(`/media/${imdbId}/${key}/file${p.size ? `?${p}` : ""}`);
  },
  // The master carries the subtitle renditions a TV needs (`sub` is the one
  // marked default); the plain media playlist is for hls.js, which draws
  // none and would only be confused by them.
  hls: (
    imdbId: string,
    key: string,
    o: { viewer: string; audio?: number; aac: boolean; sub?: string; master: boolean; trace?: string },
  ) => {
    const p = new URLSearchParams({ s: o.viewer });
    if (o.trace) p.set("traceparent", o.trace);
    if (o.audio !== undefined) p.set("audio", String(o.audio));
    if (o.aac) p.set("aac", "");
    if (o.sub && o.master) p.set("sub", o.sub);
    return withToken(`/media/${imdbId}/${key}/hls/${o.master ? "master" : "index"}.m3u8?${p}`);
  },
  subs: (imdbId: string, key: string, id: string) => `/media/${imdbId}/${key}/subs/${id}`,
  sheet: (imdbId: string, key: string, n: number) => `/media/${imdbId}/${key}/trickplay/${n}`,
};

// A viewer's timing nudge on a subtitle track, kept with the file for everyone.
export const nudge = (imdbId: string, key: string, id: string, seconds: number) =>
  call<SubtitleTrack>(`/media/${imdbId}/${key}/subs/${id}/offset`, json({ seconds }, "PUT"));
