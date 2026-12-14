import * as v from "valibot";
import { readKeyframes, writeKeyframes } from "../../plan/keyframes";
import { type Check, type Enricher, type EnrichOutcome, type Probe, type Target, doc } from "@skoop/contract";
import type { EnricherModule } from "./module";
import { okAsync, type RA } from "@skoop/std/result";

const SCOPE = "keyframes";

const schema = v.optional(
  doc(
    v.strictObject({ enabled: v.optional(v.boolean(), true) }),
    "Keyframe index the web player needs to stream anything the browser cannot play as is; one ffprobe read of each file into <title>/.skoop/.",
  ),
  {},
);

const MISSING: EnrichOutcome = { status: "skipped", note: "ffprobe or ffmpeg not found" };

// Without it the daemon cannot serve the file as HLS, so it is essential.
// The file's own index (Cues, MP4 sample tables) makes it cheap; the
// fallback reads the whole file and is what the progress is for.
export const keyframesEnricher = (probe: Probe & { available: boolean }): Enricher => {
  const run = (t: Target, onProgress: (ratio: number) => void): RA<EnrichOutcome> =>
    probe
      .streams(t.path)
      .andThen((info) => probe.keyframes(t.path, info?.duration, onProgress))
      .andThen((index) =>
        index === undefined
          ? okAsync(MISSING)
          : writeKeyframes(t.path, index).map((): EnrichOutcome => ({
              status: "done",
              note: `${index.times.length} keyframes`,
            })),
      );
  return {
    name: SCOPE,
    essential: true,
    apply: (t, onProgress = () => {}) =>
      readKeyframes(t.path).andThen((have) =>
        have ? okAsync({ status: "skipped" as const, note: "already indexed" }) : run(t, onProgress),
      ),
    test: () =>
      Promise.resolve<Check>(
        probe.available
          ? { name: SCOPE, ok: true, detail: "from the file's cues, else one ffprobe read per file" }
          : { name: SCOPE, ok: false, detail: "ffprobe not found" },
      ),
  };
};

export const keyframes: EnricherModule<"keyframes", typeof schema> = {
  schemas: { keyframes: schema },
  build: ({ keyframes: cfg }, d) => (cfg.enabled ? keyframesEnricher(d.probe) : undefined),
};
