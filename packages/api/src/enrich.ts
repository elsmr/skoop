import type { BunRequest } from "bun";
import { invalid, EnrichRequest } from "@skoop/contract";
import type * as T from "@skoop/contract";
import type { Ctx } from "./api";
import { body, target } from "./http";
import type { Media } from "./media";
import { okAsync, type RA } from "@skoop/std/result";

export const enrichRoutes = (ctx: Ctx, runView: (id: number) => RA<T.RunView | undefined>, files: Media) => {
  const { pl, guard, respond, publish } = ctx;
  return {
    // The player asks for this when it meets a file without its essential
    // enrichments; the snapshot carries their progress. Already running is
    // not an error.
    "/api/items/:imdb/index/:key": {
      POST: guard("library:read", (req: BunRequest<"/api/items/:imdb/index/:key">) =>
        respond(
          target(req.params)
            .andThen(([id, key]) => files.reindex(id, key))
            .andTee(publish),
        ),
      ),
    },
    // `skoop library enrich` when the daemon is up: the rows run here, so nothing
    // races reconcile on one file. `dir` is checked against the library
    // roots in the pipeline; the response is what the snapshot will show.
    "/api/enrich": {
      POST: guard("downloads:write", (req: Request) =>
        respond(
          body(req, EnrichRequest)
            .andThen((r) => pl.queueEnrich(r).mapErr((f) => (f.scope === "enrich" ? invalid(f.message) : f)))
            .andThen(({ run, rows, skipped }) => {
              const queued = pl.startEnrich(rows);
              publish();
              return (run ? runView(run.id) : okAsync(undefined)).map((view): T.Enriched => ({
                run: view,
                queued,
                skipped,
              }));
            }),
        ),
      ),
    },
  };
};
