import * as v from "valibot";
import type { Enricher, Probe } from "../../types";
import type { Accel } from "../hwaccel";

// Descriptions double as editor hover text: schema/config.json is generated
// from ConfigSchema (bun run schema) and referenced by `#:schema` in config.toml.
export const doc = <T extends v.GenericSchema>(schema: T, text: string) => v.pipe(schema, v.description(text));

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
