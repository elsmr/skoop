import { invalid } from "@skoop/contract";
import type * as T from "@skoop/contract";
import type { Ctx } from "./api";
import type { Media } from "./media";
import type { Handlers } from "./ops";
import { okAsync, type RA } from "@skoop/std/result";

export const enrichHandlers = (
  ctx: Ctx,
  runView: (id: number) => RA<T.RunView | undefined>,
  files: Media,
): Pick<Handlers, "reindex" | "enrich"> => {
  const { pl, publish } = ctx;
  return {
    // The player asks for this when it meets a file without its essential
    // enrichments; the snapshot carries their progress. Already running is
    // not an error.
    reindex: ({ params }) => files.reindex(params.imdb, params.key).andTee(publish),
    // `skoop library enrich` when the daemon is up: the rows run here, so nothing
    // races reconcile on one file. `dir` is checked against the library
    // roots in the pipeline; the response is what the snapshot will show.
    enrich: ({ body }) =>
      pl
        .queueEnrich(body)
        .mapErr((f) => (f.scope === "enrich" ? invalid(f.message) : f))
        .andThen(({ run, rows, skipped }) => {
          const queued = pl.startEnrich(rows);
          publish();
          return (run ? runView(run.id) : okAsync(undefined)).map((view): T.Enriched => ({
            run: view,
            queued,
            skipped,
          }));
        }),
  };
};
