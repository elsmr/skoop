import type { BunRequest } from "bun";
import { errAsync, fail, lift, parse, ResultAsync } from "@skoop/core";
import * as v from "valibot";
import type { Ctx } from "./api";
import { body, passthrough, query, served, target, TRACEPARENT, urlOf } from "./http";
import type { HlsOptions, Media } from "./media";

// The /media routes: a title's files, its HLS renditions, subtitles and
// trickplay sheets. A <video> or a Cast receiver loads these, so every one
// also takes the token in the query.
const seconds = v.pipe(v.string(), v.transform(Number), v.number(), v.minValue(0));
const Window = v.object({ from: v.optional(seconds, "0"), to: v.optional(seconds, "600") });
export const SubId = v.pipe(v.string(), v.regex(/^[se]\d+$/));
const Nudge = v.object({ seconds: v.pipe(v.number(), v.minValue(-600), v.maxValue(600)) });
// `s` tells two players on one file apart; the page picks it at random.
const HlsQuery = v.pipe(
  v.object({
    s: v.optional(v.pipe(v.string(), v.maxLength(32)), ""),
    audio: v.optional(v.pipe(v.string(), v.transform(Number), v.integer(), v.minValue(0))),
    aac: v.optional(v.string()),
    access_token: v.optional(v.string()),
    sub: v.optional(SubId),
    notext: v.optional(v.string()),
    // Written back into every playlist line: nothing but the W3C shape gets through.
    traceparent: v.optional(v.pipe(v.string(), v.regex(TRACEPARENT))),
  }),
  v.transform((q): HlsOptions => ({
    viewer: q.s,
    audio: q.audio,
    aac: q.aac !== undefined,
    token: q.access_token,
    sub: q.sub,
    text: q.notext === undefined,
    trace: q.traceparent,
  })),
);
const HlsName = v.union([
  v.literal("master.m3u8"),
  v.literal("index.m3u8"),
  v.literal("init.mp4"),
  v.pipe(v.string(), v.regex(/^\d+\.m4s$/)),
]);
const SubName = v.union([v.literal("index.m3u8"), v.pipe(v.string(), v.regex(/^\d+\.vtt$/))]);
const SHEET_CACHE = "private, max-age=86400, no-transform";

export const mediaRoutes = ({ guard, respond }: Ctx, files: Media) => ({
  "/media/:imdb/:key/file": {
    GET: guard(
      "media:read",
      (req: BunRequest<"/media/:imdb/:key/file">) =>
        passthrough(
          target(req.params).andThen(([id, key]) => files.file(id, key, urlOf(req).searchParams.has("download"))),
        ),
      { query: true },
    ),
  },
  "/media/:imdb/:key/trickplay/:n": {
    GET: guard(
      "media:read",
      (req: BunRequest<"/media/:imdb/:key/trickplay/:n">) =>
        passthrough(
          target(req.params)
            .andThen(([id, key]) =>
              /^\d+$/.test(req.params.n)
                ? files.sheet(id, key, Number(req.params.n))
                : errAsync(fail("not-found", `sheet index expected, got ${req.params.n}`)),
            )
            .andThen((path) => served(req, path, SHEET_CACHE, "sheet")),
        ),
      { query: true },
    ),
  },
  "/media/:imdb/:key/hls/:name": {
    GET: guard(
      "media:read",
      (req: BunRequest<"/media/:imdb/:key/hls/:name">) =>
        passthrough(
          ResultAsync.combine([
            target(req.params),
            lift(parse("api", HlsName)(req.params.name)),
            lift(query(req, HlsQuery)),
          ]).andThen(([[id, key], name, o]) => {
            if (name === "master.m3u8") return files.master(id, key, o);
            if (name === "index.m3u8") return files.playlist(id, key, o);
            if (name === "init.mp4") return files.init(id, key, o);
            const from = Number(/^bytes=(\d+)-$/.exec(req.headers.get("range") ?? "")?.[1] ?? 0);
            return files.segment(id, key, o, Number.parseInt(name, 10), req.signal, from);
          }),
        ),
      { query: true },
    ),
  },
  "/media/:imdb/:key/hls/subs/:id/:name": {
    GET: guard(
      "media:read",
      (req: BunRequest<"/media/:imdb/:key/hls/subs/:id/:name">) =>
        passthrough(
          ResultAsync.combine([
            target(req.params),
            lift(parse("api", SubId)(req.params.id)),
            lift(parse("api", SubName)(req.params.name)),
            lift(query(req, HlsQuery)),
          ]).andThen(([[id, key], sub, name, o]) =>
            name === "index.m3u8"
              ? files.subtitlePlaylist(id, key, sub, o)
              : files.subtitleSegment(id, key, sub, Number.parseInt(name, 10), req.signal),
          ),
        ),
      { query: true },
    ),
  },
  "/media/:imdb/:key/subs/:id": {
    GET: guard(
      "media:read",
      (req: BunRequest<"/media/:imdb/:key/subs/:id">) =>
        passthrough(
          target(req.params).andThen(([id, key]) =>
            lift(query(req, Window)).andThen((w) => files.subtitle(id, key, req.params.id, w, req.signal)),
          ),
        ),
      { query: true },
    ),
  },
  // A viewer's timing nudge, kept with the file: any viewer may set it.
  "/media/:imdb/:key/subs/:id/offset": {
    PUT: guard("watch", (req: BunRequest<"/media/:imdb/:key/subs/:id/offset">) =>
      respond(
        ResultAsync.combine([target(req.params), lift(parse("api", SubId)(req.params.id)), body(req, Nudge)]).andThen(
          ([[id, key], sub, nudge]) => files.nudge(id, key, sub, nudge.seconds),
        ),
      ),
    ),
  },
});
