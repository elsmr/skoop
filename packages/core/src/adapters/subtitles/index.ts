import * as v from "valibot";
import { doc, type SubtitleProvider } from "@skoop/contract";
import { opensubtitles } from "./opensubtitles";
import { subdl } from "./subdl";

export const ProvidersSchema = v.object({
  providers: v.optional(v.array(v.string()), ["subdl", "opensubtitles"]),
  // Older configs and databases hold a login, and without its key once that is removed in the app.
  opensubtitles: v.optional(
    v.strictObject({
      api_key: v.optional(v.string()),
      user: v.optional(doc(v.unknown(), "No longer used: the API key is enough.")),
      pass: v.optional(doc(v.unknown(), "No longer used: the API key is enough.")),
    }),
  ),
  subdl: v.optional(v.strictObject({ api_key: v.string() })),
});
export type ProvidersConfig = v.InferOutput<typeof ProvidersSchema>;

export const subtitleProviders = (s: ProvidersConfig): SubtitleProvider[] => {
  const all = new Map<string, SubtitleProvider | undefined>([
    ["subdl", s.subdl ? subdl(s.subdl) : undefined],
    ["opensubtitles", s.opensubtitles?.api_key ? opensubtitles(s.opensubtitles.api_key) : undefined],
  ]);
  return s.providers.map((n) => all.get(n)).filter((p): p is SubtitleProvider => p !== undefined);
};
