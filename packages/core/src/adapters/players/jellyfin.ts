import * as v from "valibot";
import { type ImdbId, isImdbId, type Kind, type Player } from "@skoop/contract";
import { toCheck } from "../check";
import { getJson, qs, request, statusOf } from "../http";
import { attempt, errAsync, present, ResultAsync } from "@skoop/std/result";

const Items = v.object({
  Items: v.array(
    v.object({
      Id: v.string(),
      ServerId: v.optional(v.string()),
      ProviderIds: v.optional(v.record(v.string(), v.string())),
    }),
  ),
});

const VirtualFolders = v.array(v.object({ Locations: v.array(v.string()), CollectionType: v.nullish(v.string()) }));

const Users = v.array(
  v.object({ Id: v.string(), Name: v.string(), Policy: v.optional(v.object({ IsAdministrator: v.boolean() })) }),
);

// Only what progress needs from a BaseItemDto. Ticks are 100 ns.
const UserItem = v.object({
  Id: v.string(),
  Type: v.string(),
  ProviderIds: v.optional(v.record(v.string(), v.string())),
  SeriesId: v.optional(v.string()),
  ParentIndexNumber: v.optional(v.number()),
  IndexNumber: v.optional(v.number()),
  RunTimeTicks: v.optional(v.number()),
  UserData: v.optional(
    v.object({
      PlaybackPositionTicks: v.optional(v.number()),
      Played: v.optional(v.boolean()),
      LastPlayedDate: v.nullish(v.string()),
    }),
  ),
});
type UserItem = v.InferOutput<typeof UserItem>;
const UserItems = v.object({ Items: v.array(UserItem) });

const KIND_OF: Record<string, Kind> = { movies: "movie", tvshows: "series" };
const TICKS_PER_SECOND = 10_000_000;

const imdbOf = (ids: Record<string, string> | undefined): ImdbId | undefined => {
  const id = ids?.Imdb?.toLowerCase();
  return id && isImdbId(id) ? id : undefined;
};

const pad = (n: number) => String(n).padStart(2, "0");
const instant = (s: string | null | undefined) =>
  s ? attempt("jellyfin", () => Temporal.Instant.from(s)).unwrapOr(undefined) : undefined;

// Skoop's `watch` invariant: a row is partway (position, not watched) or done
// (watched, position 0). Jellyfin can hold both — a finished title being
// rewatched — and the rewatch wins, since that is what Continue watching shows.
export const toProgress = (items: UserItem[], seriesImdb: Map<string, ImdbId>): Player.ProgressRow[] =>
  present(
    items.map((i) => {
      const imdbId =
        i.Type === "Episode" ? (i.SeriesId ? seriesImdb.get(i.SeriesId) : undefined) : imdbOf(i.ProviderIds);
      const key =
        i.Type !== "Episode"
          ? "movie"
          : i.ParentIndexNumber !== undefined && i.IndexNumber !== undefined
            ? `S${pad(i.ParentIndexNumber)}E${pad(i.IndexNumber)}`
            : undefined;
      if (!imdbId || !key) return undefined;
      const position = Math.floor((i.UserData?.PlaybackPositionTicks ?? 0) / TICKS_PER_SECOND);
      const duration = i.RunTimeTicks ? Math.floor(i.RunTimeTicks / TICKS_PER_SECOND) : undefined;
      const updatedAt = instant(i.UserData?.LastPlayedDate);
      return position > 0
        ? { imdbId, key, position, duration, watched: false, updatedAt }
        : { imdbId, key, position: 0, duration, watched: i.UserData?.Played ?? false, updatedAt };
    }),
  );

// POST /Library/Media/Updated scans just the folders holding the given paths
// (the same call Jellyfin's own realtime monitor makes). A server too old
// for it answers 404; then the whole library is refreshed instead.
export const jellyfin = (cfg: {
  url: string;
  api_key: string;
}): Player & Player.Libraries & Player.Users & Player.Progress => {
  const base = cfg.url.replace(/\/$/, "");
  const headers = {
    Authorization: `MediaBrowser Token="${cfg.api_key}", Client="skoop", Device="cli", DeviceId="skoop", Version="0.1"`,
  };
  const refreshAll = () => request("jellyfin", `${base}/Library/Refresh`, { method: "POST", headers });
  // `AnyProviderIdEquals` is silently ignored by Jellyfin 10.9–12 (verified:
  // it returns the unfiltered list), so the type's items are listed with
  // their provider ids and matched here. A few hundred rows, one request.
  const itemsOf = (type: "Movie" | "Series") => {
    const query = qs({ IncludeItemTypes: type, Recursive: true, Fields: "ProviderIds" });
    return getJson("jellyfin", `${base}/Items?${query}`, Items, { headers });
  };
  // Jellyfin ANDs `Filters`, so touched items take one request per state.
  const userItems = (userId: string, filter: "IsPlayed" | "IsResumable") =>
    getJson(
      "jellyfin",
      `${base}/Users/${userId}/Items?${qs({
        Recursive: true,
        IncludeItemTypes: "Movie,Episode",
        Fields: "ProviderIds,UserData",
        Filters: filter,
      })}`,
      UserItems,
      { headers },
    ).map((r) => r.Items);
  return {
    name: "jellyfin",
    refresh: (paths) =>
      paths.length === 0
        ? refreshAll().map(() => undefined)
        : request("jellyfin", `${base}/Library/Media/Updated`, {
            method: "POST",
            headers: { ...headers, "Content-Type": "application/json" },
            body: JSON.stringify({ Updates: paths.map((Path) => ({ Path, UpdateType: "Created" })) }),
            retries: 1,
          })
            .orElse((f) => (statusOf(f) === 404 ? refreshAll() : errAsync(f)))
            .map(() => undefined),
    locate: (item) =>
      itemsOf(item.kind === "movie" ? "Movie" : "Series").map((r) => {
        const hit = r.Items.find((i) => imdbOf(i.ProviderIds) === item.imdbId.toLowerCase());
        return hit
          ? `${base}/web/index.html#!/details?id=${hit.Id}${hit.ServerId ? `&serverId=${hit.ServerId}` : ""}`
          : undefined;
      }),
    libraries: () =>
      getJson("jellyfin", `${base}/Library/VirtualFolders`, VirtualFolders, { headers }).map((folders) =>
        present(
          folders.map((f) => {
            const kind = f.CollectionType ? KIND_OF[f.CollectionType] : undefined;
            return kind ? { kind, paths: f.Locations } : undefined;
          }),
        ),
      ),
    users: () =>
      getJson("jellyfin", `${base}/Users`, Users, { headers }).map((us) =>
        us.map((u) => ({ id: u.Id, name: u.Name, admin: u.Policy?.IsAdministrator ?? false })),
      ),
    // An episode's own ProviderIds.Imdb is the episode's id; the series' comes
    // from the series list. Played and resumable can overlap (a rewatch), so
    // rows are deduplicated by item id before mapping.
    progress: (userId) =>
      ResultAsync.combine([itemsOf("Series"), userItems(userId, "IsResumable"), userItems(userId, "IsPlayed")]).map(
        ([series, resumable, played]) => {
          const seriesImdb = new Map(
            series.Items.flatMap((s): [string, ImdbId][] => {
              const id = imdbOf(s.ProviderIds);
              return id ? [[s.Id, id]] : [];
            }),
          );
          const byId = new Map([...played, ...resumable].map((i) => [i.Id, i]));
          return toProgress([...byId.values()], seriesImdb);
        },
      ),
    test: () =>
      toCheck(
        "jellyfin",
        getJson("jellyfin", `${base}/System/Info`, v.object({ Version: v.string() }), { headers }),
        (i) => `v${i.Version} at ${cfg.url}`,
      ),
  };
};
