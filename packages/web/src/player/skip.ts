import { clock } from "@/player/labels";
import type { Skip as Marker } from "@skoop/contract";

export const STEP = 10;
export const SETTLE_MS = 750;
// Held, a key repeats at a pace that can be read, and the step grows with the hold.
export const REPEAT_MS = 110;
export const stepAfter = (heldMs: number) => (heldMs > 3000 ? 60 : heldMs > 1400 ? 30 : STEP);

// A skip under way: where it began and how far it has come. `n` counts the
// presses; `stuck` when the last one could not move. A drag is one too, that
// neither holds playback nor moves the picture until it is dropped.
export type Skipping = { origin: number; total: number; dir: 1 | -1; n: number; stuck: boolean; drag?: boolean };

const to = (s: Skipping | undefined, at: number, target: number, end: number) => {
  const origin = s?.origin ?? at;
  const total = Math.min(Math.max(end, origin), Math.max(0, target)) - origin;
  return { origin, total };
};
export const press = (s: Skipping | undefined, at: number, by: number, end: number): Skipping => {
  const was = s?.total ?? 0;
  const next = to(s, at, (s?.origin ?? at) + was + by, end);
  return { ...next, dir: by < 0 ? -1 : 1, n: (s?.n ?? 0) + 1, stuck: next.total === was };
};
export const dragged = (s: Skipping | undefined, at: number, target: number, end: number): Skipping => {
  const next = to(s, at, target, end);
  return { ...next, dir: next.total < (s?.total ?? 0) ? -1 : 1, n: 0, stuck: false, drag: true };
};
export const targetOf = (s: Skipping) => s.origin + s.total;

// Seconds while they read at a glance, a clock once they do not; nothing at all for no distance.
export const distance = (seconds: number) => {
  const n = Math.round(Math.abs(seconds));
  return n === 0 ? undefined : `${seconds > 0 ? "+" : "−"}${n < 100 ? `${n}s` : clock(n)}`;
};

export type Segment = { from: number; to: number; kind?: Marker["kind"] };
// The bar cut where the intro and the credits begin and end.
export const segments = (skips: readonly Marker[], duration: number): Segment[] => {
  const marked = skips
    .map((s) => ({ kind: s.kind, from: Math.max(0, s.start), to: Math.min(s.end ?? duration, duration) }))
    .filter((s) => s.to > s.from && (s.kind === "credits" || s.to < duration))
    .toSorted((a, b) => a.from - b.from);
  const cut = marked.reduce<Segment[]>((done, s) => {
    const at = done.at(-1)?.to ?? 0;
    if (s.from < at) return done;
    return [...done, ...(s.from > at ? [{ from: at, to: s.from }] : []), s];
  }, []);
  const at = cut.at(-1)?.to ?? 0;
  return at < duration || cut.length === 0 ? [...cut, { from: at, to: duration }] : cut;
};
