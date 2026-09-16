import type { Config } from "../../config";
import type { SubtitleProvider } from "../../types";
import { opensubtitles } from "./opensubtitles";
import { subdl } from "./subdl";

export const subtitleProviders = (c: Config): SubtitleProvider[] => {
  const s = c.enrich.subtitles;
  const all = new Map<string, SubtitleProvider | undefined>([
    ["subdl", s.subdl ? subdl(s.subdl) : undefined],
    ["opensubtitles", s.opensubtitles ? opensubtitles(s.opensubtitles) : undefined],
  ]);
  return s.providers.map((n) => all.get(n)).filter((p): p is SubtitleProvider => p !== undefined);
};
