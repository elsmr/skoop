import { type RefObject, useEffect, useRef, useState } from "react";
import { toast, useMedia } from "@skoop/ui";
import { paint } from "@skoop/subtitles";
import { pickedSub } from "@/player/carry";
import { usePrefs } from "@/prefs";
import { type Active, cues, defaultSub, offersAll, preferred } from "@/player/subtitles";
import type { MediaFile } from "@skoop/contract";
import { nudge } from "@/api/streams";

// Whether the screen shows HDR right now (the OS's view; an external SDR
// monitor or HDR switched off both read as false).
const HDR_SCREEN = "(dynamic-range: high)";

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
  // How much of the bottom the controls cover, in pixels: bitmap cues keep clear of it.
  floor: number,
  initial?: string | null,
) => {
  const { overlay, canvas } = boxes;
  const wanted = preferred(file, languages);
  const [sub, show] = useState<string | undefined>(() =>
    initial === undefined ? defaultSub(file, languages) : file.subtitles.find((s) => s.id === initial)?.id,
  );
  // What on brings back.
  const [last, setLast] = useState(sub);
  const setSub = (id: string | undefined) => {
    show(id);
    if (id !== undefined) setLast(id);
    pickedSub(imdbId, file, id);
  };
  // Whether a line is up now.
  const [showing, setShowing] = useState(false);
  const [all, setAll] = useState(() => offersAll(file, wanted));
  // Whatever is on is in the list, one carried over from the last episode too.
  const offered = all
    ? file.subtitles
    : [...wanted, ...file.subtitles.filter((s) => s.id === sub && !wanted.includes(s))];
  const engine = useRef<ReturnType<typeof cues>>(undefined);
  const active = useRef<Active[]>([]);
  // Subtitles get their HDR style only when the picture is HDR and so is the screen.
  const hdr = useMedia(HDR_SCREEN) && file.video?.hdr !== undefined;
  // Bitmap cues are drawn with the style, so a change of it draws them again.
  const style = usePrefs((p) => (hdr ? p.subtitlesHdr : p.subtitles));
  // A nudge on top of what the daemon measured lives with the file, so a
  // drifting track is fixed once for everyone; edits made here show at once.
  const [nudged, setNudged] = useState<Record<string, number>>({});
  const timing = file.subtitles.find((s) => s.id === sub)?.timing;
  const auto = timing?.offset ?? 0;
  const manual = sub === undefined ? 0 : (nudged[sub] ?? timing?.manual ?? 0);
  const offset = Math.round((auto + manual) * 1000) / 1000;
  // Stepping through values saves only the one it rests on, so a slow answer
  // cannot put an earlier one back.
  const unsaved = useRef<{ timer: ReturnType<typeof setTimeout>; save: () => void }>(undefined);
  const setManual = (seconds: number) => {
    if (sub === undefined) return;
    const rounded = Math.round(Math.min(600, Math.max(-600, seconds)) * 1000) / 1000;
    setNudged((n) => ({ ...n, [sub]: rounded }));
    clearTimeout(unsaved.current?.timer);
    const save = () => {
      unsaved.current = undefined;
      void nudge(imdbId, file.key, sub, rounded).orTee((f) => toast.error(f.message));
    };
    unsaved.current = { timer: setTimeout(save, 400), save };
  };
  // Another track, or the player closing: what is pending is saved now.
  useEffect(
    () => () => {
      clearTimeout(unsaved.current?.timer);
      unsaved.current?.save();
    },
    [sub],
  );

  const redraw = useRef(() => {});
  useEffect(() => {
    redraw.current = () => canvas.current && paint(canvas.current, active.current, floor);
    // A frame later: the style's variables are set by App's effect, which runs after this one.
    const frame = requestAnimationFrame(() => redraw.current());
    return () => cancelAnimationFrame(frame);
  }, [canvas, floor, style]);

  useEffect(() => {
    if (!el) return;
    engine.current ??= cues(el, imdbId, file, (list) => {
      active.current = list;
      setShowing(list.length > 0);
      overlay.current?.replaceChildren(
        ...list
          .filter((a) => a.bitmap === undefined)
          .map((a) => {
            const line = document.createElement("div");
            line.append(a.cue.getCueAsHTML());
            return line;
          }),
      );
      redraw.current();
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
    const ro = new ResizeObserver(() => redraw.current());
    ro.observe(c);
    return () => ro.disconnect();
  }, [el, canvas]);

  // Off, or on again with the track that was on, else the first there is.
  const turnOn = () => sub === undefined && setSub(last ?? offered[0]?.id ?? file.subtitles[0]?.id);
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
    showing,
    turnOn,
    toggle: () => (sub === undefined ? turnOn() : setSub(undefined)),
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
