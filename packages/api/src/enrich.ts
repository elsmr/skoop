import type { BunRequest } from "bun";
import { invalid, okAsync, type RA } from "@skoop/core";
import * as v from "valibot";
import type * as T from "./types";
import type { Ctx } from "./api";
import { body, positive, target } from "./http";

const EnrichBody = v.object({
  dir: v.optional(v.pipe(v.string(), v.startsWith("/"))),
  downloadId: v.optional(positive),
  only: v.optional(v.array(v.string())),
  force: v.optional(v.boolean()),
});

export const enrichRoutes = (ctx: Ctx, runView: (id: number) => RA<T.RunView | undefined>) => {
  const { pl, guard, respond, publish, item } = ctx;
  return {
    // The player asks for this when it meets a file without its essential
    // enrichments; the snapshot carries their progress. Already running is
    // not an error.
    "/api/items/:imdb/index/:key": {
      POST: guard("library:read", (req: BunRequest<"/api/items/:imdb/index/:key">) =>
        respond(
          target(req.params)
            .andThen(([id, key]) => item(id).andThen((i) => pl.reindex(i, key)))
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
          body(req, EnrichBody)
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
