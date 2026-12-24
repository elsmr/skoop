// generated — edit packages/ui/tokens/*.json, then `bun run --cwd packages/ui tokens`

// Seconds, as motion takes them.
export const DUR = {
  press: 0.12,
  fast: 0.15,
  base: 0.2,
  slow: 0.3,
  page: 0.42,
  flash: 0.7,
  shimmer: 1.6,
  trace: 4,
  drift: 40,
  pulse: 1.8,
  glideDelay: 1.2,
  glideHold: 1.5,
} as const;

export const EASE = {
  out: [0.23, 1, 0.32, 1],
  std: [0.2, 0, 0, 1],
  emphDec: [0.05, 0.7, 0.1, 1],
  emphAcc: [0.3, 0, 0.8, 0.15],
  drawer: [0.32, 0.72, 0, 1],
  inOut: [0.42, 0, 0.58, 1],
  pulse: [0.4, 0, 0.2, 1],
} as const;

// motion's duration-based spring takes its damping ratio as 1 − bounce.
export const SPRING = {
  base: (duration = 0.3) => ({ type: "spring", duration, bounce: 0.2 }) as const,
  snappy: (duration = 0.25) => ({ type: "spring", duration, bounce: 0.1 }) as const,
};

// tailwind-merge's theme: our keys in each Tailwind namespace, so cn() knows text-meta is a size, not a colour.
export const THEME = {
  radius: ["xs", "sm", "md", "lg", "xl", "sheet"],
  font: ["sans", "serif", "mono"],
  "font-weight": ["normal", "medium", "semibold", "bold"],
  text: ["2xs", "meta", "body", "field", "title", "display-sm", "display"],
  tracking: ["eyebrow"],
  shadow: ["sm", "raised", "lift", "float", "focus", "knob"],
  "drop-shadow": ["brand-glow"],
  "text-shadow": ["art"],
  ease: ["out", "std", "emph-dec", "emph-acc", "drawer", "in-out", "pulse", "spring", "spring-snappy"],
  container: ["page", "md", "lg", "2xl", "5xl"],
};
