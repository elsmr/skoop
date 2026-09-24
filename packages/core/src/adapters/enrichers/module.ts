import * as v from "valibot";
import type { Enricher, Probe } from "@skoop/contract";
import type { Accel } from "../hwaccel";

export type EnricherDeps = {
  ffmpeg: string | undefined;
  ffprobe: string | undefined;
  probe: Probe & { available: boolean };
  accel: Accel;
  // Whether a subtitles enricher is built, so a file without text can still get some.
  fetchesSubtitles: boolean;
};

// An enricher owns its `[enrich.<key>]` block: the schema ConfigSchema
// mounts under that key, and the build from the parsed `enrich` section,
// of which it sees only its own key. `undefined` means the block leaves it
// off, so nothing gets queued.
export type EnricherModule<K extends string, S extends v.GenericSchema> = {
  schemas: { [P in K]: S };
  build(enrich: { [P in K]: v.InferOutput<S> }, deps: EnricherDeps): Enricher | undefined;
};
