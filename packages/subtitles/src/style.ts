export type SubtitleStyle = {
  size: number; // multiplier on the player's base size
  color: string;
  opacity: number; // 0.5–1; below 1 tames glare on HDR screens
  edge: "shadow" | "outline" | "none";
  background: "none" | "dim" | "solid";
  height: number; // 0–6 steps up from the lowest, each 5% of the picture's height
};
export const DEFAULT_SUBTITLES: SubtitleStyle = {
  size: 1,
  color: "#e6e6e6",
  opacity: 1,
  edge: "shadow",
  background: "none",
  height: 0,
};
// Used when an HDR picture plays on an HDR screen: SDR white sits well
// above the picture's average level there and glares.
export const DEFAULT_SUBTITLES_HDR: SubtitleStyle = {
  size: 1,
  color: "#cfcfcf",
  opacity: 0.85,
  edge: "shadow",
  background: "none",
  height: 0,
};
// A look is colour, edge and background, and nothing else: size, height and
// brightness are about the screen and stay as they are. Each is a delta over
// the range's default, so on HDR it keeps the dimmer colour that stops white glaring.
export type SubtitleLook = Pick<SubtitleStyle, "color" | "edge" | "background">;
const LOOKS = {
  default: {},
  outline: { edge: "outline" },
  boxed: { edge: "none", background: "dim" },
  classic: { color: "#ffe45c" },
} satisfies Record<string, Partial<SubtitleLook>>;
export type LookName = keyof typeof LOOKS;
export const LOOK_NAMES: readonly LookName[] = ["default", "outline", "boxed", "classic"];
export const lookStyle = (name: LookName, hdr: boolean): SubtitleLook => {
  const { color, edge, background } = hdr ? DEFAULT_SUBTITLES_HDR : DEFAULT_SUBTITLES;
  return { color, edge, background, ...LOOKS[name] };
};
// The look a style has, whatever its size, height and brightness; none when it is the viewer's own.
export const lookOf = (s: SubtitleLook, hdr: boolean): LookName | undefined =>
  LOOK_NAMES.find((name) => {
    const l = lookStyle(name, hdr);
    return s.color.toLowerCase() === l.color && s.edge === l.edge && s.background === l.background;
  });

export const SUBTITLE_SIZES = [0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5] as const;
export const SUBTITLE_BRIGHTNESS = [0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 1] as const;
export const SUBTITLE_HEIGHTS = [0, 1, 2, 3, 4, 5, 6] as const;
// The next value along, or the same one at the end. A stored value that is not
// in the list steps to its neighbour.
export const stepped = (values: readonly number[], value: number, by: 1 | -1) =>
  (by > 0 ? values.find((v) => v > value) : values.findLast((v) => v < value)) ?? value;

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
    ...(typeof r.height === "number" && Number.isInteger(r.height) && r.height >= 0 && r.height <= 6
      ? { height: r.height }
      : {}),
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
  height: String(s.height),
  bg: s.background === "solid" ? "#000" : s.background === "dim" ? "rgb(0 0 0 / 0.6)" : "transparent",
  shadow: s.edge === "shadow" ? SHADOW : s.edge === "outline" && !stroke ? OUTLINE : "none",
  stroke: !stroke ? "0" : s.edge === "outline" ? "0.07em #000" : s.edge === "shadow" ? "0.03em rgb(0 0 0 / 0.7)" : "0",
});
// Sets them on the document; the HDR set goes under `subtitle-hdr`.
export const applySubtitles = (s: SubtitleStyle, prefix = "subtitle", stroke = true) => {
  for (const [k, v] of Object.entries(cssVars(s, stroke)))
    document.documentElement.style.setProperty(`--${prefix}-${k}`, v);
};
