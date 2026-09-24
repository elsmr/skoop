import { mkdir, stat } from "node:fs/promises";
import { dirname } from "node:path";
import * as v from "valibot";
import { keyframesPath, readKeyframes } from "../../plan/keyframes";
import {
  type Check,
  type Enricher,
  type Keyframes,
  type EnrichOutcome,
  type Probe,
  type Target,
  doc,
} from "@skoop/contract";
import type { EnricherModule } from "./module";
import { attemptAsync, okAsync, type RA } from "@skoop/std/result";

const SCOPE = "keyframes";

const schema = v.optional(
  doc(
    v.strictObject({ enabled: v.optional(v.boolean(), true) }),
    "Keyframe index the web player needs to stream anything the browser cannot play as is; one ffprobe read of each file into <title>/.skoop/.",
  ),
  {},
);

const fs = <T>(p: Promise<T>) => attemptAsync(SCOPE, p);

const MISSING: EnrichOutcome = { status: "skipped", note: "ffprobe or ffmpeg not found" };

// Without it the daemon cannot serve the file as HLS, so it is essential.
// The file's own Cues make it cheap; the fallback reads the whole file and
// is what the progress is for.
export const keyframesEnricher = (probe: Probe & { available: boolean }): Enricher => {
  const run = (t: Target, onProgress: (ratio: number) => void): RA<EnrichOutcome> => {
    const out = keyframesPath(t.path);
    return fs(stat(t.path)).andThen((s) =>
      probe
        .streams(t.path)
        .andThen((info) => probe.keyframes(t.path, info?.duration, onProgress))
        .andThen((index) => {
          if (index === undefined) return okAsync(MISSING);
          const full: Keyframes = { ...index, size: s.size, mtimeMs: s.mtimeMs };
          return fs(mkdir(dirname(out), { recursive: true }).then(() => Bun.write(out, JSON.stringify(full)))).map(
            (): EnrichOutcome => ({ status: "done", note: `${index.times.length} keyframes` }),
          );
        }),
    );
  };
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
