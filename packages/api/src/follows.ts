import type { BunRequest } from "bun";
import {
  deleteFollow,
  errAsync,
  FollowState,
  getFollow,
  ImdbId,
  lift,
  listFollows,
  okAsync,
  parseScope,
  traverse,
  updateFollow,
} from "@skoop/core";
import * as v from "valibot";
import type { Ctx } from "./api";
import { body, idOf, missing, positive } from "./http";

const NewFollow = v.object({
  imdbId: ImdbId,
  scope: v.string(),
  quality: v.optional(v.string()),
  client: v.optional(v.string()),
});

export const followRoutes = (ctx: Ctx) => {
  const { pl, db, guard, respond, publish, item } = ctx;
  const follow = (r: v.InferOutput<typeof NewFollow>) =>
    lift(parseScope(r.scope)).andThen((scope) =>
      item(r.imdbId).andThen((i) => pl.follow(i, scope, { quality: r.quality, client: r.client })),
    );
  const followById = (id: number) =>
    lift(getFollow(db, id)).andThen((f) => (f ? okAsync(f) : errAsync(missing(`no follow ${id}`))));
  return {
    "/api/follows": {
      GET: guard("library:read", () => respond(lift(listFollows(db)))),
      POST: guard("follows:write", (req: Request) => respond(body(req, NewFollow).andThen(follow).andTee(publish))),
    },
    // Search now instead of waiting for the timer: the follows named, or every
    // active one. Grabs happen here, where every other grab does.
    "/api/follows/check": {
      POST: guard("follows:write", (req: Request) =>
        respond(
          body(req, v.object({ ids: v.optional(v.array(positive)) }))
            .andThen(({ ids }) =>
              ids === undefined ? lift(listFollows(db, { state: "active" })) : traverse(ids, (id) => followById(id)),
            )
            .andThen((rows) => pl.runFollows(rows, { fresh: true }))
            .andTee(publish),
        ),
      ),
    },
    "/api/follows/:id": {
      PATCH: guard("follows:write", (req: BunRequest<"/api/follows/:id">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(followById)
            .andThen((f) =>
              body(req, v.object({ state: FollowState })).andThen((p) =>
                lift(updateFollow(db, f.id, { state: p.state })),
              ),
            )
            .andTee(publish),
        ),
      ),
      DELETE: guard("follows:write", (req: BunRequest<"/api/follows/:id">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(followById)
            .andThen((f) => lift(deleteFollow(db, f.id)))
            .andTee(publish)
            .map((deleted) => ({ deleted })),
        ),
      ),
    },
  };
};
