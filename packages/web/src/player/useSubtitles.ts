import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MediaFile } from "@/api";
import type { Frame } from "@/player/pgs";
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

const images = new WeakMap<Frame, OffscreenCanvas>();
const image = (f: Frame) => {
  const hit = images.get(f);
  if (hit) return hit;
  const c = new OffscreenCanvas(f.w, f.h);
  c.getContext("2d")?.putImageData(new ImageData(f.rgba, f.w, f.h), 0, 0);
  images.set(f, c);
  return c;
};

// PGS frames sit on the disc's video plane (usually 1920×1080), which is
// fitted into the canvas the way the picture is, so a cue authored into the
// letterbox bar stays there. The size preference scales each frame about
// its bottom centre; colour and edge are baked into the pixels.
const paint = (canvas: HTMLCanvasElement, active: Active[]) => {
  const dpr = window.devicePixelRatio || 1;
  const cw = canvas.clientWidth;
  const ch = canvas.clientHeight;
  canvas.width = cw * dpr;
  canvas.height = ch * dpr;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.scale(dpr, dpr);
  const size = Number(getComputedStyle(canvas).getPropertyValue("--subtitle-scale")) || 1;
  for (const { bitmap } of active) {
    if (!bitmap) continue;
    const k = Math.min(cw / bitmap.screen.w, ch / bitmap.screen.h);
    const ox = (cw - bitmap.screen.w * k) / 2;
    const oy = (ch - bitmap.screen.h * k) / 2;
    for (const f of bitmap.frames) {
      const w = f.w * k * size;
      const h = f.h * k * size;
      ctx.drawImage(image(f), ox + (f.x + f.w / 2) * k - w / 2, oy + (f.y + f.h) * k - h, w, h);
    }
  }
};

// Timing offsets, keyed by file and track: a drifting track is fixed once.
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
export const useSubtitles = (el: HTMLVideoElement | null, imdbId: string, file: MediaFile, languages: string[]) => {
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
  const offset = offsetKey === undefined ? 0 : (offsets[offsetKey] ?? 0);
  const setOffset = (seconds: number) => {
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
    if (sub !== undefined) engine.current.offset(sub, offset);
  }, [el, sub, offset, imdbId, file]);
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
    setOffset,
  };
};
