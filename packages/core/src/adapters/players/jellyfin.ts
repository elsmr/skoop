import * as v from "valibot";
import { errAsync } from "../../result";
import type { Player } from "../../types";
import { toCheck } from "../check";
import { getJson, qs, request, statusOf } from "../http";

const Items = v.object({
  Items: v.array(
    v.object({
      Id: v.string(),
      ServerId: v.optional(v.string()),
      ProviderIds: v.optional(v.record(v.string(), v.string())),
    }),
  ),
});

// POST /Library/Media/Updated scans just the folders holding the given paths
// (the same call Jellyfin's own realtime monitor makes). A server too old
// for it answers 404; then the whole library is refreshed instead.
export const jellyfin = (cfg: { url: string; api_key: string }): Player => {
  const base = cfg.url.replace(/\/$/, "");
  const headers = {
    Authorization: `MediaBrowser Token="${cfg.api_key}", Client="skoop", Device="cli", DeviceId="skoop", Version="0.1"`,
  };
  const refreshAll = () => request("jellyfin", `${base}/Library/Refresh`, { method: "POST", headers });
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
    // `AnyProviderIdEquals` is silently ignored by Jellyfin 10.9–12 (verified:
    // it returns the unfiltered list), so the type's items are listed with
    // their provider ids and matched here. A few hundred rows, one request.
    locate: (item) =>
      getJson(
        "jellyfin",
        `${base}/Items?${qs({
          IncludeItemTypes: item.kind === "movie" ? "Movie" : "Series",
          Recursive: true,
          Fields: "ProviderIds",
        })}`,
        Items,
        { headers },
      ).map((r) => {
        const hit = r.Items.find((i) => i.ProviderIds?.Imdb?.toLowerCase() === item.imdbId.toLowerCase());
        return hit
          ? `${base}/web/index.html#!/details?id=${hit.Id}${hit.ServerId ? `&serverId=${hit.ServerId}` : ""}`
          : undefined;
      }),
    test: () =>
      toCheck(
        "jellyfin",
        getJson("jellyfin", `${base}/System/Info`, v.object({ Version: v.string() }), { headers }),
        (i) => `v${i.Version} at ${cfg.url}`,
      ),
  };
};
