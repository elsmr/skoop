import type * as v from "valibot";
import type { Enricher } from "@skoop/contract";
import { keyframes } from "./keyframes";
import type { EnricherDeps } from "./module";
import { skips } from "./skips";
import { subtitles } from "./subtitles";
import { timing } from "./timing";
import { trickplay } from "./trickplay";
import { present } from "@skoop/std/result";

export { type EnricherDeps, type EnricherModule } from "./module";

// Adding an enricher is one module beside this file and one entry in each
// list. Each module names its own `[enrich.<key>]` block; ConfigSchema
// spreads them all.
export const enrichSchemas = {
  ...subtitles.schemas,
  ...trickplay.schemas,
  ...keyframes.schemas,
  ...skips.schemas,
  ...timing.schemas,
};

const ENRICHERS = [subtitles, trickplay, keyframes, skips, timing];

// The parsed `[enrich]` section: each module's own block.
type Enrich = { [K in keyof typeof enrichSchemas]: v.InferOutput<(typeof enrichSchemas)[K]> };

export const buildEnrichers = (enrich: Enrich, deps: Omit<EnricherDeps, "fetchesSubtitles">): Enricher[] => {
  const fetcher = subtitles.build(enrich, { ...deps, fetchesSubtitles: false });
  const full = { ...deps, fetchesSubtitles: fetcher !== undefined };
  return present(ENRICHERS.map((m) => (m === subtitles ? fetcher : m.build(enrich, full))));
};
