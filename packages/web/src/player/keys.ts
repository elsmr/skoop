// YouTube's keys, as what each does to the player. `local` is false while
// the TV plays: volume, mute and full screen are the <video>'s and have
// nothing to act on then.
export type KeyContext = {
  local: boolean;
  mini: boolean;
  // Frame steps (, and .) work while the <video> is paused.
  canStep: boolean;
  time: number;
  duration: number;
  volume: number;
  intro?: number;
  toggle: () => void;
  skip: (by: number) => void;
  seek: (t: number) => void;
  setVolume: (v: number) => void;
  mute: () => void;
  fullscreen: () => void;
  cycleSubtitles: () => void;
  rate: (f: (r: number) => number) => void;
  // Set while the next episode is on offer.
  next?: () => void;
  close: () => void;
  dismiss?: () => void;
  // The browser's floating window, in or out; the corner in the tab, in or out.
  pip: () => void;
  corner?: () => void;
};

// What a key press does, or undefined when it is not the player's: with a
// modifier, or while a field or a menu has focus (menus own arrows, Escape
// and typeahead).
export const keyAction = (
  e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; target: EventTarget | null },
  c: KeyContext,
): (() => void) | undefined => {
  if (e.metaKey || e.ctrlKey || e.altKey) return undefined;
  if (
    e.target instanceof HTMLElement &&
    (e.target.tagName === "INPUT" || e.target.closest("[role=menu],[role=dialog]"))
  )
    return undefined;
  const digit = /^[0-9]$/.test(e.key) ? Number(e.key) : undefined;
  if (digit !== undefined) return () => c.seek((c.duration * digit) / 10);
  const local: Record<string, () => void> = c.local
    ? {
        ArrowUp: () => c.setVolume(c.volume + 0.05),
        ArrowDown: () => c.setVolume(c.volume - 0.05),
        m: c.mute,
        f: c.fullscreen,
      }
    : {};
  const handlers: Record<string, () => void> = {
    ...local,
    Escape: () => (c.mini ? c.dismiss?.() : document.fullscreenElement ? void document.exitFullscreen() : c.close()),
    " ": c.toggle,
    k: c.toggle,
    j: () => c.skip(-10),
    l: () => c.skip(10),
    ArrowLeft: () => c.skip(-5),
    ArrowRight: () => c.skip(5),
    c: c.cycleSubtitles,
    p: c.pip,
    i: () => c.corner?.(),
    s: () => c.intro !== undefined && c.seek(c.intro),
    n: () => c.next?.(),
    Home: () => c.seek(0),
    End: () => c.seek(c.duration - 1),
    ",": () => c.canStep && c.seek(c.time - 1 / 24),
    ".": () => c.canStep && c.seek(c.time + 1 / 24),
    "<": () => c.rate((r) => Math.max(0.25, r - 0.25)),
    ">": () => c.rate((r) => Math.min(2, r + 0.25)),
  };
  return handlers[e.key];
};
