import type { AnimationSequence } from "motion";

// The logo's eyes, and the peek they do: open, glance one way, blink, glance
// the other, close. Shared with the receiver (packages/receiver/src/ui.ts),
// which runs it with motion's vanilla animate(). Every peek is dealt afresh
// so the loop on the TV does not read as a loop.
//
// Both eye shapes are the same six cubic segments so motion morphs one into
// the other: the arch's inner edge drops to become the oval's lower half.

// The resting arch, identical to a stroked semicircle (r 3.5, width 2.4,
// round caps): outer arc, right cap, inner arc, left cap.
export const closed = (cx: number) =>
  `M${cx - 4.7} 30C${cx - 4.7} 27.404 ${cx - 2.596} 25.3 ${cx} 25.3C${cx + 2.596} 25.3 ${cx + 4.7} 27.404 ${cx + 4.7} 30` +
  `C${cx + 4.7} 31.6 ${cx + 2.3} 31.6 ${cx + 2.3} 30C${cx + 2.3} 28.73 ${cx + 1.27} 27.7 ${cx} 27.7` +
  `C${cx - 1.27} 27.7 ${cx - 2.3} 28.73 ${cx - 2.3} 30C${cx - 2.3} 31.6 ${cx - 4.7} 31.6 ${cx - 4.7} 30Z`;

// An oval (rx 3, ry 4) centred on (cx, 30.5); sx squashes it when the eyes
// turn, sy flattens it for a blink and bend bows the flattened shape down
// in the middle, so a blink is a soft smile rather than a dash.
export const open = (cx: number, sx = 1, sy = 1, bend = 0) => {
  const p = (dx: number, dy: number) =>
    `${(cx + dx * sx).toFixed(3)} ${(30.5 + dy * sy + bend * (1 - (dx / 3) ** 2)).toFixed(3)}`;
  return (
    `M${p(-3, 0)}C${p(-3, -2.209)} ${p(-1.657, -4)} ${p(0, -4)}C${p(1.657, -4)} ${p(3, -2.209)} ${p(3, 0)}` +
    `C${p(3, 1.061)} ${p(2.684, 2.078)} ${p(2.121, 2.828)}C${p(1.558, 3.578)} ${p(0.796, 4)} ${p(0, 4)}` +
    `C${p(-0.796, 4)} ${p(-1.558, 3.578)} ${p(-2.121, 2.828)}C${p(-2.684, 2.078)} ${p(-3, 1.061)} ${p(-3, 0)}Z`
  );
};

export const EYES = { l: 24, r: 36 } as const;
// Open eyes sit a little closer together than the arches.
const OPEN = { l: 25, r: 35 } as const;

// Duration-based springs so each move fits its slot: motion merges an
// element's segments into one track, and a physics spring's settle time
// would overlap the next segment and stretch the timeline.
const spring = { type: "spring", duration: 0.4, bounce: 0.35 } as const; // token-exempt: the logo's choreography
// The body is heavier than the eyes: it starts a beat later, settles later and swings more.
const loose = { type: "spring", duration: 0.6, bounce: 0.5 } as const; // token-exempt: the logo's choreography
const LAG = 0.06;
// The trail is dragged behind the body and catches up on its own.
const drag = { duration: 0.12, ease: "easeOut" } as const; // token-exempt: the logo's choreography
const catchUp = { type: "spring", duration: 0.7, bounce: 0.4 } as const; // token-exempt: the logo's choreography
const shut = { duration: 0.1, ease: "easeIn" } as const; // token-exempt: the logo's choreography
const reopen = { type: "spring", duration: 0.22, bounce: 0.3 } as const; // token-exempt: the logo's choreography
const flick = { duration: 0.06, ease: "easeOut" } as const; // token-exempt: the logo's choreography

const rnd = (lo: number, hi: number) => lo + Math.random() * (hi - lo);

const eyes = (l: string, r: string, at: number, t: object = spring): AnimationSequence => [
  [".eye-l", { d: l }, { ...t, at }],
  [".eye-r", { d: r }, { ...t, at: "<" }],
];
// Eyes turned by dx, faking perspective: both crowd the side being looked
// at, the far eye swinging 1.5× further; the near eye, on the side turning
// away from the viewer, foreshortens most. sy < 1 blinks in that direction.
const turned = (dx: number, sy = 1, bend = 0) => {
  const eye = (cx: number, far: boolean) => open(cx + dx * (far ? 1.5 : 1), dx ? (far ? 0.94 : 0.86) : 1, sy, bend);
  return [eye(OPEN.l, dx > 0), eye(OPEN.r, dx < 0)] as const;
};
// Pulled along by the eyes: tilts, shifts and narrows a touch towards the side looked at.
const face = (dx: number) => ({ rotate: dx * (dx < 0 ? 1.8 : 2.3), x: dx * 0.8, scaleX: dx ? 0.95 : 1 });
// A glance from one direction to another: a tiny dip the opposite way first
// (anticipation), then the eyes, then the body, then the trail catching up.
// Segments on one element must not overlap, so the slots below are fixed:
// eyes settle by at + 0.4, body by at + 0.66, trail by at + 0.84.
const glance = (from: number, to: number, at: number): AnimationSequence => [
  ...eyes(...turned(from + (from - to) * 0.15), at - 0.08, { duration: 0.08, ease: "easeOut" }), // token-exempt: the logo's choreography
  ...eyes(...turned(to), at),
  [".face", face(to), { ...loose, at: at + LAG }],
  [".trail", { x: (from - to) * 0.5 }, { ...drag, at }],
  [".trail", { x: 0 }, { ...catchUp, at: at + 0.14 }],
];
// Hold a gaze, with the odd tiny dart the eyes make when fixating.
const hold = (dx: number, from: number, until: number): AnimationSequence => {
  const out: AnimationSequence = [];
  for (let t = from + rnd(0.2, 0.4); t < until; t += rnd(0.3, 0.5)) {
    out.push(...eyes(...turned(dx + rnd(-0.25, 0.25)), t, flick));
  }
  return out;
};
// Shut and reopen in the current direction, lids down for a moment only; done by at + 0.3.
const blink = (dx: number, at: number): AnimationSequence => [
  ...eyes(...turned(dx, 0.2, 0.6), at, { duration: 0.07, ease: "easeIn" }), // token-exempt: the logo's choreography
  ...eyes(...turned(dx), at + 0.08, reopen),
];
const rest = (at: number, t: object = shut) => eyes(closed(EYES.l), closed(EYES.r), at, t);
// Done looking: one motion from the last gaze straight into the arches
// (which are centred, so the eyes drift home as they shut), body and trail
// settling alongside.
const close = (from: number, at: number): AnimationSequence => [
  ...rest(at, { type: "spring", duration: 0.5, bounce: 0.15 }), // token-exempt: the logo's choreography
  [".face", face(0), { ...loose, at: at + LAG }],
  [".trail", { x: from * 0.5 }, { ...drag, at }],
  [".trail", { x: 0 }, { ...catchUp, at: at + 0.14 }],
];

export const peek = (): AnimationSequence => {
  // Which way first, how long each gaze holds, whether it blinks twice.
  const first = Math.random() < 0.5 ? -2.2 : 3;
  const second = first < 0 ? 3 : -2.2;
  const twice = Math.random() < 0.3;
  const t1 = 0.56 + rnd(0, 0.15);
  const b = t1 + 0.6 + rnd(0.1, 0.5);
  const t2 = b + (twice ? 0.72 : 0.36) + 0.1;
  const t3 = t2 + 0.6 + rnd(0.4, 0.9);
  return [
    // Open with a small pop: a touch taller, then relax.
    ...eyes(open(OPEN.l, 1, 1.12), open(OPEN.r, 1, 1.12), 0, { duration: 0.18, ease: "easeOut" }), // token-exempt: the logo's choreography
    ...eyes(...turned(0), 0.18, { type: "spring", duration: 0.3, bounce: 0.3 }), // token-exempt: the logo's choreography
    ...glance(0, first, t1),
    ...hold(first, t1 + 0.4, b - 0.15),
    ...blink(first, b),
    ...(twice ? blink(first, b + 0.36) : []),
    ...glance(first, second, t2),
    ...hold(second, t2 + 0.4, t3 - 0.25),
    ...close(second, t3),
  ];
};

// Back to the resting logo from wherever a peek was interrupted.
export const settle: AnimationSequence = [
  ...rest(0, spring),
  [".face", face(0), { ...loose, at: LAG }],
  [".trail", { x: 0 }, { ...catchUp, at: 0 }],
];
