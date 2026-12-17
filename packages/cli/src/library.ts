import { ImdbId, Kind, PAGE_MAX } from "@skoop/contract";
import { listFollows } from "@skoop/core";
import * as v from "valibot";
import { enrich } from "./enrich";
import { import_ } from "./import";
import { type Command, type Ctx, EXIT, fromDaemon, print } from "./main";
import { organize } from "./organize";
import { c, titled } from "./style";
import { okAsync, type RA } from "@skoop/std/result";

// What `/api/library` carries that a listing needs. Episode counts come from
// the daemon's background scan and are missing until it has reached a title.
const Row = v.object({
  imdbId: ImdbId,
  kind: Kind,
  folder: v.string(),
  item: v.optional(v.object({ title: v.string(), year: v.optional(v.number()) })),
  episodes: v.optional(v.object({ aired: v.number(), owned: v.number(), seasons: v.number() })),
});
type Row = v.InferOutput<typeof Row>;
const Page = v.object({ rows: v.array(Row), total: v.number() });

// The whole library, a page at a time.
const everyTitle = (ctx: Ctx, got: Row[] = []): RA<Row[]> =>
  fromDaemon(ctx, "library", `/api/library?limit=${PAGE_MAX}&offset=${got.length}`, Page).andThen((page) => {
    const all = [...got, ...page.rows];
    return page.rows.length > 0 && all.length < page.total ? everyTitle(ctx, all) : okAsync(all);
  });

const titleOf = (r: Row) => (r.item ? titled(r.item) : r.folder);

const onDisk = (r: Row) => {
  const e = r.episodes;
  if (r.kind === "movie" || !e) return "";
  const missing = e.aired - e.owned;
  return `${e.owned}/${e.aired} episodes · ${e.seasons} season${e.seasons === 1 ? "" : "s"}${missing > 0 ? c.yellow(` · ${missing} missing`) : ""}`;
};

const ls: Command = {
  name: "ls",
  summary: "titles in the library with their IMDb ids, what is on disk and what is followed",
  description:
    "The IMDb id is the reference every command takes in place of a title: skoop follow tt…, skoop download tt…, skoop quality pin tt… hd, skoop library enrich tt…. The query narrows by title.",
  args: "[query]",
  examples: ["skoop library ls", "skoop library ls signal", "skoop library ls --json"],
  run: (ctx: Ctx) =>
    everyTitle(ctx).map((rows) => {
      const q = ctx.positionals.join(" ").toLowerCase();
      const followed = new Set(
        listFollows(ctx.db, { state: "active" })
          .unwrapOr([])
          .map((f) => f.imdbId),
      );
      const shown = rows
        .filter((r) => titleOf(r).toLowerCase().includes(q))
        .toSorted((a, b) => titleOf(a).localeCompare(titleOf(b)))
        .map((r) => ({ ...r, followed: followed.has(r.imdbId) }));
      const width = Math.max(0, ...shown.map((r) => titleOf(r).length));
      const scanning = shown.some((r) => r.kind === "series" && !r.episodes);
      print(ctx.json, shown, () =>
        shown.length
          ? shown
              .map((r) =>
                [
                  c.dim(r.imdbId.padEnd(10)),
                  titleOf(r).padEnd(width),
                  r.kind.padEnd(6),
                  onDisk(r),
                  r.followed ? c.cyan("followed") : "",
                ]
                  .filter(Boolean)
                  .join("  "),
              )
              .concat(scanning ? [c.dim("episode counts are still being scanned; run it again in a moment")] : [])
              .join("\n")
          : q
            ? `nothing in the library matches "${q}"`
            : "the library is empty",
      );
      return EXIT.ok;
    }),
};

export const library: Command = {
  name: "library",
  summary: "media already on disk: list it, organize it, enrich it, import from Jellyfin",
  subcommands: [ls, organize, enrich, import_],
};
