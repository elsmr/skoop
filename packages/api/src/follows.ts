import type { BunRequest } from "bun";
import { FollowCheck, FollowUpdate, FollowRequest } from "@skoop/contract";
import { deleteFollow, getFollow, listFollows, parseScope, updateFollow } from "@skoop/core";
import type { Ctx } from "./api";
import { body, idOf, missing } from "./http";
import { errAsync, lift, okAsync, traverse } from "@skoop/std/result";

export const followRoutes = (ctx: Ctx) => {
  const { pl, db, guard, respond, publish, item } = ctx;
  const follow = (r: FollowRequest) =>
    lift(parseScope(r.scope)).andThen((scope) =>
      item(r.imdbId).andThen((i) => pl.follow(i, scope, { quality: r.quality, client: r.client })),
    );
  const followById = (id: number) =>
    lift(getFollow(db, id)).andThen((f) => (f ? okAsync(f) : errAsync(missing(`no follow ${id}`))));
  return {
    "/api/follows": {
      GET: guard("library:read", () => respond(lift(listFollows(db)))),
      POST: guard("follows:write", (req: Request) => respond(body(req, FollowRequest).andThen(follow).andTee(publish))),
    },
    // Search now instead of waiting for the timer: the follows named, or every
    // active one. Grabs happen here, where every other grab does.
    "/api/follows/check": {
      POST: guard("follows:write", (req: Request) =>
        respond(
          body(req, FollowCheck)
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
              body(req, FollowUpdate).andThen((p) => lift(updateFollow(db, f.id, { state: p.state, skip: p.skip }))),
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
