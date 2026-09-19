import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MediaFile } from "@/api";
import { paint } from "@skoop/subtitles";
import { type Active, cues, preferred } from "@/player/subtitles";

// Whether the screen shows HDR right now (the OS's view; an external SDR
// monitor or HDR switched off both read as false).
const HDR_SCREEN = "(dynamic-range: high)";
const useHdrScreen = () =>
  useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(HDR_SCREEN);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(HDR_SCREEN).matches,
  );

// The viewer's own timing nudge, keyed by file and track, on top of whatever
// the daemon measured: a drifting track is fixed once.
const OFFSETS = "skoop.subOffsets";
const readOffsets = (): Record<string, number> => {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(OFFSETS) ?? "{}");
    if (typeof raw !== "object" || raw === null) return {};
    return Object.fromEntries(
      Object.entries(raw).filter((e): e is [string, number] => typeof e[1] === "number" && Number.isFinite(e[1])),
    );
  } catch {
    return {};
  }
};

// Which track is on, which are offered, and the boxes the cues are drawn in:
// text into `overlay`, PGS onto `canvas`.
// The first non-forced track in the viewer's languages is the default; the
// menu offers only those until asked for all.
// `lift`: what the source adds to the file's timeline. Cues come in file
// time; it is added silently, outside the offset the viewer sees and nudges.
export const useSubtitles = (
  el: HTMLVideoElement | null,
  imdbId: string,
  file: MediaFile,
  languages: string[],
  lift: number,
) => {
  const wanted = preferred(file, languages);
  const [sub, setSub] = useState<string | undefined>(() => wanted.find((s) => !s.forced)?.id);
  const [all, setAll] = useState(wanted.length === 0);
  const offered = all ? file.subtitles : wanted;
  const engine = useRef<ReturnType<typeof cues>>(undefined);
  const overlay = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const active = useRef<Active[]>([]);
  // Subtitles get their HDR style only when the picture is HDR and so is the screen.
  const hdr = useHdrScreen() && file.video?.hdr !== undefined;
  const [offsets, setOffsets] = useState(readOffsets);
  const offsetKey = sub === undefined ? undefined : `${imdbId}/${file.key}/${sub}`;
  const timing = file.subtitles.find((s) => s.id === sub)?.timing;
  const auto = timing?.offset ?? 0;
  const manual = offsetKey === undefined ? 0 : (offsets[offsetKey] ?? 0);
  const offset = Math.round((auto + manual) * 1000) / 1000;
  const setManual = (seconds: number) => {
    if (offsetKey === undefined) return;
    const { [offsetKey]: _, ...rest } = offsets;
    const rounded = Math.round(seconds * 1000) / 1000;
    const next = rounded === 0 ? rest : { ...rest, [offsetKey]: rounded };
    localStorage.setItem(OFFSETS, JSON.stringify(next));
    setOffsets(next);
  };

  useEffect(() => {
    if (!el) return;
    engine.current ??= cues(el, imdbId, file, (list) => {
      active.current = list;
      overlay.current?.replaceChildren(
        ...list
          .filter((a) => a.bitmap === undefined)
          .map((a) => {
            const line = document.createElement("div");
            line.append(a.cue.getCueAsHTML());
            return line;
          }),
      );
      if (canvas.current) paint(canvas.current, list);
    });
    engine.current.show(sub);
    if (sub !== undefined) engine.current.offset(sub, offset + lift);
  }, [el, sub, offset, lift, imdbId, file]);
  // Safari lists the HLS master's subtitle renditions as tracks and would
  // draw them itself; they exist for a TV, the page draws its own.
  useEffect(() => {
    if (!el) return;
    const list = el.textTracks;
    const mute = () => {
      for (const t of list) if (!engine.current?.owns(t) && t.mode !== "disabled") t.mode = "disabled";
    };
    list.addEventListener("addtrack", mute);
    list.addEventListener("change", mute);
    return () => {
      list.removeEventListener("addtrack", mute);
      list.removeEventListener("change", mute);
    };
  }, [el]);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const ro = new ResizeObserver(() => paint(c, active.current));
    ro.observe(c);
    return () => ro.disconnect();
  }, [el]);

  const cycle = () => {
    const ids = offered.map((s) => s.id);
    const i = sub === undefined ? -1 : ids.indexOf(sub);
    setSub(i + 1 >= ids.length ? undefined : ids[i + 1]);
  };
  // Embedded tracks are fetched in windows as playback approaches them.
  const tick = () => {
    if (sub?.startsWith("e")) engine.current?.show(sub);
  };

  return {
    sub,
    setSub,
    offered,
    all,
    showAll: () => setAll(true),
    cycle,
    tick,
    overlay,
    canvas,
    hdr,
    offset,
    auto,
    // The framerate ratio the daemon already applied to the track as served.
    rate: timing?.rate ?? 1,
    manual,
    setManual,
  };
};
