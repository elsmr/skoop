import type { Config } from "../../config";
import { present } from "../../result";
import type { Enricher } from "../../types";
import { keyframes } from "./keyframes";
import type { EnricherDeps } from "./module";
import { skips } from "./skips";
import { subtitles } from "./subtitles";
import { timing } from "./timing";
import { trickplay } from "./trickplay";

export { doc, type EnricherDeps, type EnricherModule } from "./module";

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

export const buildEnrichers = (enrich: Config["enrich"], deps: Omit<EnricherDeps, "fetchesSubtitles">): Enricher[] => {
  const fetcher = subtitles.build(enrich, { ...deps, fetchesSubtitles: false });
  const full = { ...deps, fetchesSubtitles: fetcher !== undefined };
  return present(ENRICHERS.map((m) => (m === subtitles ? fetcher : m.build(enrich, full))));
};
