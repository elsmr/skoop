import { isImdbId, type Kind, type MediaItem } from "@skoop/contract";
import { confident, libraryIds, listFollows, type Pipeline, plausible, splitQuery } from "@skoop/core";
import type { Ctx } from "./main";
import { choice, isTty, pick } from "./prompt";
import { imdb, titled } from "./style";
import { errAsync, fail, okAsync, type RA, ResultAsync } from "@skoop/std/result";

export const label = (i: MediaItem) => `${titled(i)} · ${i.kind} · ${imdb(i.imdbId)}`;

// Ambiguity is broken by the library first: if exactly one candidate is
// already on disk, that is the best match. A terminal always picks, with the
// best one preselected: a typo still finds some title. `--yes`, `--json` and
// scripts take the best, or stop with the candidates when there is none.
const resolveItem = (pl: Pipeline, ctx: Ctx, title: string, year: number | undefined, kind?: Kind): RA<MediaItem> =>
  ResultAsync.combine([pl.meta.search(title, kind), libraryIds(pl.lib)]).andThen(([items, inLibrary]) => {
    if (items.length === 0) return errAsync(fail("title", `nothing found for "${title}"`));
    const held = items.filter((i) => inLibrary.has(i.imdbId));
    const best = confident(title, year, items) ?? (held.length === 1 ? held[0] : undefined);
    const first = items.slice(0, 8);
    const top = best && !first.includes(best) ? [best, ...first.slice(0, 7)] : first;
    const yes = ctx.flags.yes === true;
    if (!isTty() || yes || ctx.json) {
      const sure = best ?? (yes ? plausible(title, items) : undefined);
      return sure
        ? okAsync(sure)
        : errAsync(
            choice(`"${title}" is ambiguous; pass its IMDb id${yes ? "" : " or --yes"}`, top.map(label), ctx.json),
          );
    }
    const followed = new Set(
      listFollows(ctx.db, { state: "active" })
        .unwrapOr([])
        .map((f) => f.imdbId),
    );
    const hint = (i: MediaItem) =>
      [inLibrary.has(i.imdbId) && "in library", followed.has(i.imdbId) && "followed", i.overview?.slice(0, 60)]
        .filter(Boolean)
        .join(" · ");
    return pick(
      `Which "${title}"?`,
      top.map((i) => ({ value: i, label: label(i), hint: hint(i) })),
      best ?? top[0],
    );
  });

// A title as typed on the command line. An IMDb id (what `skoop library ls`
// lists) is taken as is; anything else is searched.
export const resolveTitle = (pl: Pipeline, ctx: Ctx, query: string, kind?: Kind): RA<MediaItem> => {
  if (isImdbId(query))
    return pl.meta.get(query, kind).andThen((i) => (i ? okAsync(i) : errAsync(fail("title", `${query} not found`))));
  const q = splitQuery(query);
  return resolveItem(pl, ctx, q.title, q.year, kind);
};
