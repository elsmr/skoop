import { attemptAsync } from "@skoop/std/result";
import { langCode, language } from "@/shared/languages";
import { m as msg } from "@/paraglide/messages";
import { asText, isCommentary, type Label, uniq } from "@/player/labels";
import { type Bitmap, type BitmapCue, type Cue, parseSup, parseVtt, PGS } from "@skoop/subtitles";
import type { MediaFile } from "@skoop/contract";
import { mediaUrl } from "@/api/streams";

export type Active = { cue: VTTCue; bitmap?: Bitmap };

// A sidecar is fetched once. An embedded track is fetched in windows as the
// viewer approaches them: the daemon reads only that stretch of the file.
const WINDOW = 600;
// A window of a file still downloading comes back cut at the download front;
// it is asked for again this long after.
const REFETCH_MS = 10_000;
// Tracks stay `hidden`: the browser times the cues, `onActive` gets the
// active ones and we draw them, so size and style are ours on every browser.
// A PGS cue is an empty VTTCue for timing, its bitmap looked up by id.
export const cues = (v: HTMLVideoElement, imdbId: string, file: MediaFile, onActive: (active: Active[]) => void) => {
  const tracks = new Map<string, TextTrack>();
  const loaded = new Map<string, Set<number>>();
  const seen = new Set<string>();
  const bitmaps = new Map<string, Bitmap>();
  // Seconds added to a track's cue times; cues already on the track are
  // shifted in place, later windows arrive shifted.
  const offsets = new Map<string, number>();
  // While the browser shows the picture somewhere the overlay is not (its
  // own picture-in-picture window), it draws the on track itself.
  const shown: { id: string | undefined; native: boolean } = { id: undefined, native: false };
  const on = () => (shown.native ? "showing" : "hidden");
  const add = (trackId: string, track: TextTrack, list: (Cue | BitmapCue)[]) => {
    const shift = offsets.get(trackId) ?? 0;
    for (const c of list) {
      // Neighbouring windows can both carry a PGS cue that straddles them,
      // with different ends: the start alone names it.
      const id = "bitmap" in c ? `${track.label}|${c.start}|pgs` : `${track.label}|${c.start}|${c.end}|${c.text}`;
      if (seen.has(id) || c.end <= c.start) continue;
      seen.add(id);
      const cue = new VTTCue(Math.max(0, c.start + shift), Math.max(0, c.end + shift), "bitmap" in c ? "" : c.text);
      if ("bitmap" in c) {
        cue.id = id;
        bitmaps.set(id, c.bitmap);
      }
      track.addCue(cue);
    }
  };
  const fetchWindow = (id: string, track: TextTrack, n: number) => {
    const windows = loaded.get(id) ?? new Set<number>();
    loaded.set(id, windows);
    if (windows.has(n)) return;
    windows.add(n);
    const url = mediaUrl.subs(imdbId, file.key, id);
    const embedded = id.startsWith("e");
    const bitmap = file.subtitles.find((s) => s.id === id)?.codec === PGS;
    // The element's duration is the download front; the daemon's cut is at or past it.
    const cut =
      embedded &&
      file.downloading !== undefined &&
      !(v.duration >= Math.min((n + 1) * WINDOW, (file.duration ?? Infinity) - 1));
    void attemptAsync("subtitles", fetch(embedded ? `${url}?from=${n * WINDOW}&to=${(n + 1) * WINDOW}` : url))
      .andThen((r) =>
        attemptAsync<(Cue | BitmapCue)[]>(
          "subtitles",
          !r.ok ? Promise.resolve([]) : bitmap ? r.bytes().then(parseSup) : r.text().then(parseVtt),
        ),
      )
      .match(
        (list) => {
          add(id, track, list);
          if (cut) setTimeout(() => windows.delete(n), REFETCH_MS);
        },
        () => windows.delete(n),
      );
  };
  return {
    owns: (t: TextTrack) => [...tracks.values()].includes(t),
    offset: (id: string, by: number) => {
      const delta = by - (offsets.get(id) ?? 0);
      offsets.set(id, by);
      if (delta === 0) return;
      for (const c of tracks.get(id)?.cues ?? []) {
        c.startTime = Math.max(0, c.startTime + delta);
        c.endTime = Math.max(0, c.endTime + delta);
      }
    },
    present: (native: boolean) => {
      shown.native = native;
      const t = shown.id === undefined ? undefined : tracks.get(shown.id);
      if (t) t.mode = on();
      if (native) onActive([]);
    },
    show: (id: string | undefined) => {
      shown.id = id;
      for (const [k, t] of tracks) t.mode = k === id ? on() : "disabled";
      if (id === undefined) return onActive([]);
      const meta = file.subtitles.find((s) => s.id === id);
      if (!tracks.has(id)) {
        const t = v.addTextTrack("subtitles", asText(trackLabel(meta)), meta?.lang);
        t.mode = on();
        t.addEventListener("cuechange", () => {
          if (t.mode === "hidden")
            onActive(
              [...(t.activeCues ?? [])]
                .filter((c): c is VTTCue => c instanceof VTTCue)
                .map((cue) => ({ cue, bitmap: bitmaps.get(cue.id) })),
            );
        });
        tracks.set(id, t);
      }
      const track = tracks.get(id);
      if (!track) return;
      if (!id.startsWith("e")) return fetchWindow(id, track, 0);
      const n = Math.floor(v.currentTime / WINDOW);
      fetchWindow(id, track, n);
      if (v.currentTime % WINDOW > WINDOW * 0.75) fetchWindow(id, track, n + 1);
    },
  };
};

// The language (with SDH / forced) names a track. Release-group titles
// ("Stripped SRT", "English [SDH]") repeat that or say nothing, so they are
// only shown when there is no language to show.
const FORMAT: Record<string, string> = {
  subrip: "SRT",
  srt: "SRT",
  ass: "ASS",
  ssa: "SSA",
  mov_text: "MP4",
  webvtt: "VTT",
  vtt: "VTT",
  text: "TXT",
  [PGS]: "PGS",
};
const trackName = (t: MediaFile["subtitles"][number]) =>
  uniq([
    language(t.lang) ?? t.title ?? msg.subtitles(),
    t.sdh ? "SDH" : undefined,
    t.forced ? msg.forced() : undefined,
    isCommentary(t) ? msg.commentary() : undefined,
  ]).join(" · ");
// The format (SRT, ASS) only when two rows would otherwise read the same.
export const trackLabel = (
  t: MediaFile["subtitles"][number] | undefined,
  among: MediaFile["subtitles"] = [],
): Label => {
  if (!t) return { name: msg.subtitles() };
  const name = trackName(t);
  const twins = among.filter((o) => trackName(o) === name);
  return {
    name,
    detail:
      twins.length > 1 ? `${FORMAT[t.codec] ?? t.codec.toUpperCase()}${t.title ? ` · ${t.title}` : ""}` : undefined,
  };
};

// Tracks in the viewer's languages, best language first.
export const preferred = (file: MediaFile, languages: string[]) =>
  file.subtitles
    .map((s) => ({ s, rank: languages.indexOf(langCode(s.lang) ?? "") }))
    .filter((x) => x.rank >= 0)
    .toSorted((a, b) => a.rank - b.rank)
    .map((x) => x.s);
// A short list is offered whole: "All languages" only earns its row when
// filtering hides enough to matter.
export const offersAll = (file: MediaFile, wanted: MediaFile["subtitles"]) =>
  wanted.length === 0 || file.subtitles.length <= 5;
// The track that is on when nothing was picked: the first in the
// viewer's languages that is neither forced nor commentary.
export const defaultSub = (file: MediaFile, languages: string[]) =>
  preferred(file, languages).find((s) => !s.forced && !isCommentary(s))?.id;
