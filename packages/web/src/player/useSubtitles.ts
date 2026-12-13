import { type RefObject, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { paint } from "@skoop/subtitles";
import { type Active, cues, defaultSub, offersAll, preferred } from "@/player/subtitles";
import type { MediaFile } from "@skoop/contract";
import { nudge } from "@/api/streams";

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

// Which track is on, which are offered, and the boxes the cues are drawn in:
// text into `overlay`, PGS onto `canvas`.
// `initial` is what the opener picked (null: off); without it the first
// non-forced track in the viewer's languages is on. The menu offers only the
// viewer's languages until asked for all.
// `lift`: what the source adds to the file's timeline. Cues come in file
// time; it is added silently, outside the offset the viewer sees and nudges.
export const useSubtitles = (
  el: HTMLVideoElement | null,
  imdbId: string,
  file: MediaFile,
  languages: string[],
  lift: number,
  // Where text cues and bitmap cues are drawn; the caller renders both.
  boxes: { overlay: RefObject<HTMLDivElement | null>; canvas: RefObject<HTMLCanvasElement | null> },
  initial?: string | null,
) => {
  const { overlay, canvas } = boxes;
  const wanted = preferred(file, languages);
  const [sub, setSub] = useState<string | undefined>(() =>
    initial === undefined ? defaultSub(file, languages) : file.subtitles.find((s) => s.id === initial)?.id,
  );
  const [all, setAll] = useState(() => offersAll(file, wanted));
  const offered = all ? file.subtitles : wanted;
  const engine = useRef<ReturnType<typeof cues>>(undefined);
  const active = useRef<Active[]>([]);
  // Subtitles get their HDR style only when the picture is HDR and so is the screen.
  const hdr = useHdrScreen() && file.video?.hdr !== undefined;
  // A nudge on top of what the daemon measured lives with the file, so a
  // drifting track is fixed once for everyone; edits made here show at once.
  const [nudged, setNudged] = useState<Record<string, number>>({});
  const timing = file.subtitles.find((s) => s.id === sub)?.timing;
  const auto = timing?.offset ?? 0;
  const manual = sub === undefined ? 0 : (nudged[sub] ?? timing?.manual ?? 0);
  const offset = Math.round((auto + manual) * 1000) / 1000;
  const setManual = (seconds: number) => {
    if (sub === undefined) return;
    const rounded = Math.round(seconds * 1000) / 1000;
    setNudged((n) => ({ ...n, [sub]: rounded }));
    void nudge(imdbId, file.key, sub, rounded).orTee((f) => toast.error(f.message));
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
  }, [el, sub, offset, lift, imdbId, file, overlay, canvas]);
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
  }, [el, canvas]);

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
    present: (native: boolean) => engine.current?.present(native),
    hdr,
    offset,
    auto,
    // The framerate ratio the daemon already applied to the track as served.
    rate: timing?.rate ?? 1,
    manual,
    setManual,
  };
};
