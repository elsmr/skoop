import { dirname } from "node:path";
import * as v from "valibot";
import type { Player } from "@skoop/contract";
import { toCheck } from "../check";
import { getJson, qs, request } from "../http";
import { okAsync, ResultAsync } from "@skoop/std/result";

const Identity = v.object({ MediaContainer: v.object({ machineIdentifier: v.string() }) });
const Found = v.object({
  MediaContainer: v.object({ Metadata: v.optional(v.array(v.object({ ratingKey: v.string() }))) }),
});

const Sections = v.object({
  MediaContainer: v.object({
    Directory: v.array(
      v.object({ key: v.string(), title: v.string(), Location: v.array(v.object({ path: v.string() })) }),
    ),
  }),
});

// Plex refreshes per library section, optionally scoped to a folder; one
// request per distinct folder, in the section whose location contains it.
export const plex = (cfg: { url: string; token: string }): Player => {
  const base = cfg.url.replace(/\/$/, "");
  const headers = { "X-Plex-Token": cfg.token, Accept: "application/json" };
  const sections = () =>
    getJson("plex", `${base}/library/sections`, Sections, { headers }).map((s) => s.MediaContainer.Directory);
  return {
    name: "plex",
    refresh: (paths) =>
      sections().andThen((dirs) => {
        const folders = [...new Set(paths.map((p) => dirname(p)))];
        const calls = folders.flatMap((path) => {
          const hit = dirs.find((d) => d.Location.some((l) => path.startsWith(l.path)));
          return hit
            ? [request("plex", `${base}/library/sections/${hit.key}/refresh?${qs({ path })}`, { headers })]
            : [];
        });
        return calls.length ? ResultAsync.combine(calls).map(() => undefined) : okAsync(undefined);
      }),
    // Plex matches external guids on /library/all with the new agents too;
    // the web app needs the server's machine id in the URL.
    locate: (item) =>
      ResultAsync.combine([
        getJson("plex", `${base}/library/all?${qs({ guid: `imdb://${item.imdbId}` })}`, Found, { headers }),
        getJson("plex", `${base}/identity`, Identity, { headers }),
      ]).map(([found, id]) => {
        const key = found.MediaContainer.Metadata?.[0]?.ratingKey;
        return key
          ? `${base}/web/index.html#!/server/${id.MediaContainer.machineIdentifier}/details?key=${encodeURIComponent(`/library/metadata/${key}`)}`
          : undefined;
      }),
    test: () => toCheck("plex", sections(), (dirs) => `${dirs.length} libraries at ${cfg.url}`),
  };
};
