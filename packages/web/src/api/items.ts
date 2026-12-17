import type { Candidates, Deleted, ItemDetail, MediaFile, PlayLink, SearchHit } from "@skoop/contract";
import type { RA } from "@skoop/std/result";
import { call, everyRow } from "@/api/http";

// The detail the sheet asks for on open, started while the pointer rests on
// a card. Consumed once: a second `get` after an action fetches fresh.
let warm: { imdbId: string; res: RA<ItemDetail> } | undefined;
const item = (imdbId: string) => call<ItemDetail>(`/api/items/${imdbId}`);

export const items = {
  search: (q: string, kind?: SearchHit["kind"]) => {
    const p = new URLSearchParams({ q });
    if (kind) p.set("kind", kind);
    return everyRow<SearchHit>(`/api/search?${p}`);
  },
  prefetch: (imdbId: string) => {
    if (warm?.imdbId !== imdbId) warm = { imdbId, res: item(imdbId) };
  },
  get: (imdbId: string) => {
    if (warm?.imdbId !== imdbId) return item(imdbId);
    const { res } = warm;
    warm = undefined;
    return res;
  },
  play: (imdbId: string) => call<PlayLink[]>(`/api/items/${imdbId}/play`),
  files: (imdbId: string) => call<MediaFile[]>(`/api/items/${imdbId}/files`),
  index: (imdbId: string, key: string) =>
    call<{ queued: number }>(`/api/items/${imdbId}/index/${key}`, { method: "POST" }),
  remove: (imdbId: string) => call<Deleted>(`/api/items/${imdbId}`, { method: "DELETE" }),
  removeEpisode: (imdbId: string, key: string) =>
    call<{ removed: string[] }>(`/api/items/${imdbId}/episodes/${key}`, { method: "DELETE" }),
  removeSeason: (imdbId: string, n: number) =>
    // `skipped` (follows told to skip the season) is optional while daemons without it are around.
    call<{ removed: string[]; abandoned: number; skipped?: number }>(`/api/items/${imdbId}/seasons/${n}`, {
      method: "DELETE",
    }),
  candidates: (imdbId: string, o: { season?: number; episode?: number; quality?: string }) => {
    const p = new URLSearchParams();
    if (o.season !== undefined) p.set("season", String(o.season));
    if (o.episode !== undefined) p.set("episode", String(o.episode));
    if (o.quality !== undefined) p.set("quality", o.quality);
    return call<Candidates>(`/api/items/${imdbId}/candidates?${p}`);
  },
};
