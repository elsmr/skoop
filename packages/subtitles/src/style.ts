export type SubtitleStyle = {
  size: number; // multiplier on the player's base size
  color: string;
  opacity: number; // 0.5–1; below 1 tames glare on HDR screens
  edge: "shadow" | "outline" | "none";
  background: "none" | "dim" | "solid";
};
export const DEFAULT_SUBTITLES: SubtitleStyle = {
  size: 1,
  color: "#e6e6e6",
  opacity: 1,
  edge: "shadow",
  background: "none",
};
// Used when an HDR picture plays on an HDR screen: SDR white sits well
// above the picture's average level there and glares.
export const DEFAULT_SUBTITLES_HDR: SubtitleStyle = {
  size: 1,
  color: "#cfcfcf",
  opacity: 0.85,
  edge: "shadow",
  background: "none",
};
// Presets are deltas over the range's default, so on HDR they keep the dimmer
// colour and opacity that stop white glaring.
export const SUBTITLE_PRESETS: Record<string, Partial<SubtitleStyle>> = {
  default: {},
  large: { size: 1.25 },
  outline: { edge: "outline" },
  boxed: { edge: "none", background: "dim" },
  classic: { color: "#ffe45c" },
};
export const presetStyle = (name: string, hdr: boolean): SubtitleStyle => ({
  ...(hdr ? DEFAULT_SUBTITLES_HDR : DEFAULT_SUBTITLES),
  ...SUBTITLE_PRESETS[name],
});

export const sameStyle = (a: SubtitleStyle, b: SubtitleStyle) =>
  a.size === b.size &&
  a.color === b.color &&
  a.opacity === b.opacity &&
  a.edge === b.edge &&
  a.background === b.background;

// Only known keys with plausible values survive a round trip through storage
// or a cast message; absent keys stay absent so defaults fill them.
export const subtitleStyle = (raw: unknown): Partial<SubtitleStyle> => {
  if (typeof raw !== "object" || raw === null) return {};
  const r: Record<string, unknown> = { ...raw };
  const edge = r.edge === "shadow" || r.edge === "outline" || r.edge === "none" ? r.edge : undefined;
  const background =
    r.background === "none" || r.background === "dim" || r.background === "solid" ? r.background : undefined;
  return {
    ...(typeof r.size === "number" && r.size > 0 && r.size <= 3 ? { size: r.size } : {}),
    ...(typeof r.color === "string" && /^#[0-9a-f]{6}$/i.test(r.color) ? { color: r.color } : {}),
    ...(typeof r.opacity === "number" && r.opacity >= 0.5 && r.opacity <= 1 ? { opacity: r.opacity } : {}),
    ...(edge ? { edge } : {}),
    ...(background ? { background } : {}),
  };
};

const SHADOW = "0 0 0.16em rgb(0 0 0 / 0.9), 0 0.04em 0.1em rgb(0 0 0 / 0.85), 0 0 0.4em rgb(0 0 0 / 0.6)";
// An outline as eight hard shadows, for engines that paint a text stroke
// over the fill (Chromium before 123 ignores paint-order on HTML text, and
// that is what Cast devices run): the stroke shows as black lines inside
// the glyphs. Shadows always sit behind the fill.
const OUTLINE = ["-1 0", "1 0", "0 -1", "0 1", "-1 -1", "1 -1", "-1 1", "1 1"]
  .map((d) => `${d.replaceAll("1", "0.04em")} 0 #000`)
  .join(", ");
// The custom properties subtitles.css reads, without their `--subtitle-` prefix.
export const cssVars = (s: SubtitleStyle, stroke = true): Record<string, string> => ({
  scale: String(s.size),
  color: s.color,
  opacity: String(s.opacity),
  bg: s.background === "solid" ? "#000" : s.background === "dim" ? "rgb(0 0 0 / 0.6)" : "transparent",
  shadow: s.edge === "shadow" ? SHADOW : s.edge === "outline" && !stroke ? OUTLINE : "none",
  stroke: !stroke ? "0" : s.edge === "outline" ? "0.07em #000" : s.edge === "shadow" ? "0.03em rgb(0 0 0 / 0.7)" : "0",
});
// Sets them on the document; the HDR set goes under `subtitle-hdr`.
export const applySubtitles = (s: SubtitleStyle, prefix = "subtitle", stroke = true) => {
  for (const [k, v] of Object.entries(cssVars(s, stroke)))
    document.documentElement.style.setProperty(`--${prefix}-${k}`, v);
};
