import { deleteFollow, getFollow, listFollows, parseScope, updateFollow } from "@skoop/core";
import type { Ctx } from "./api";
import { withoutKeys } from "./downloads";
import { missing } from "./http";
import { type Handlers, pageOf } from "./ops";
import { errAsync, lift, okAsync, traverse } from "@skoop/std/result";

export const followHandlers = (
  ctx: Ctx,
): Pick<Handlers, "listFollows" | "follow" | "checkFollows" | "updateFollow" | "unfollow"> => {
  const { pl, db, publish, item } = ctx;
  const followById = (id: number) =>
    lift(getFollow(db, id)).andThen((f) => (f ? okAsync(f) : errAsync(missing(`no follow ${id}`))));
  return {
    listFollows: ({ query }) => lift(listFollows(db)).map((rows) => pageOf(rows, query)),
    follow: ({ body: r }) =>
      lift(parseScope(r.scope))
        .andThen((scope) =>
          item(r.imdbId).andThen((i) => pl.follow(i, scope, { quality: r.quality, client: r.client })),
        )
        .andTee(publish),
    // Grabs happen here, where every other grab does.
    checkFollows: ({ body: { ids } }) =>
      (ids === undefined ? lift(listFollows(db, { state: "active" })) : traverse(ids, (id) => followById(id)))
        .andThen((rows) => pl.runFollows(rows, { fresh: true }))
        .map((results) => results.map((r) => ({ ...r, downloads: r.downloads.map(withoutKeys) })))
        .andTee(publish),
    updateFollow: ({ params, body: p }) =>
      followById(params.id)
        .andThen((f) => lift(updateFollow(db, f.id, { state: p.state, skip: p.skip })))
        .andTee(publish),
    unfollow: ({ params }) =>
      followById(params.id)
        .andThen((f) => lift(deleteFollow(db, f.id)))
        .andTee(publish)
        .map((deleted) => ({ deleted })),
  };
};
