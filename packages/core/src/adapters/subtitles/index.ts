import * as v from "valibot";
import type { SubtitleProvider } from "@skoop/contract";
import { opensubtitles } from "./opensubtitles";
import { subdl } from "./subdl";

export const ProvidersSchema = v.object({
  providers: v.optional(v.array(v.string()), ["subdl", "opensubtitles"]),
  opensubtitles: v.optional(v.strictObject({ api_key: v.string(), user: v.string(), pass: v.string() })),
  subdl: v.optional(v.strictObject({ api_key: v.string() })),
});
export type ProvidersConfig = v.InferOutput<typeof ProvidersSchema>;

export const subtitleProviders = (s: ProvidersConfig): SubtitleProvider[] => {
  const all = new Map<string, SubtitleProvider | undefined>([
    ["subdl", s.subdl ? subdl(s.subdl) : undefined],
    ["opensubtitles", s.opensubtitles ? opensubtitles(s.opensubtitles) : undefined],
  ]);
  return s.providers.map((n) => all.get(n)).filter((p): p is SubtitleProvider => p !== undefined);
};
