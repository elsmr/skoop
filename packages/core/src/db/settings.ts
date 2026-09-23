import { eq } from "drizzle-orm";
import * as v from "valibot";
import { ProfileLayer } from "../config";
import { attempt, type R } from "../result";
import type { Db } from "./index";
import { type IndexerRow, type IndexerSpec, indexers, settings } from "./schema";

const SCOPE = "db.settings";
const now = () => Temporal.Now.instant();

// ---- indexers --------------------------------------------------------------

export const listIndexers = (db: Db): R<IndexerRow[]> =>
  attempt(SCOPE, () => db.select().from(indexers).orderBy(indexers.name).all());

export const getIndexer = (db: Db, name: string): R<IndexerRow | undefined> =>
  attempt(SCOPE, () => db.select().from(indexers).where(eq(indexers.name, name)).get());

export const putIndexer = (db: Db, name: string, spec: IndexerSpec, enabled = true): R<IndexerRow> =>
  attempt(SCOPE, () =>
    db
      .insert(indexers)
      .values({ name, spec, enabled })
      .onConflictDoUpdate({ target: indexers.name, set: { spec, enabled, updatedAt: now() } })
      .returning()
      .get(),
  );

export const setIndexerEnabled = (db: Db, name: string, enabled: boolean): R<IndexerRow | undefined> =>
  attempt(SCOPE, () =>
    db.update(indexers).set({ enabled, updatedAt: now() }).where(eq(indexers.name, name)).returning().get(),
  );

export const deleteIndexer = (db: Db, name: string): R<boolean> =>
  attempt(SCOPE, () => db.delete(indexers).where(eq(indexers.name, name)).returning().all().length > 0);

// ---- settings --------------------------------------------------------------

// A value that fails its schema reads as unset rather than failing the caller.
export const getSetting = <S extends v.GenericSchema>(
  db: Db,
  key: string,
  schema: S,
): R<v.InferOutput<S> | undefined> =>
  attempt(SCOPE, () => {
    const row = db.select().from(settings).where(eq(settings.key, key)).get();
    const parsed = row ? v.safeParse(schema, row.value) : undefined;
    return parsed?.success ? parsed.output : undefined;
  });

export const putSetting = (db: Db, key: string, value: unknown): R<void> =>
  attempt(SCOPE, () => {
    db.insert(settings)
      .values({ key, value })
      .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: now() } })
      .run();
  });

export const deleteSetting = (db: Db, key: string): R<void> =>
  attempt(SCOPE, () => {
    db.delete(settings).where(eq(settings.key, key)).run();
  });

export const Trackers = v.array(v.pipe(v.string(), v.regex(/^(udp|https?|wss?):\/\/\S+$/, "announce URL")));
export const TRACKERS_KEY = "trackers";

// Library roots set from the web app; either may be missing.
export const LibraryOverlay = v.partial(v.object({ movies: v.string(), shows: v.string() }));
export type LibraryOverlay = v.InferOutput<typeof LibraryOverlay>;
export const LIBRARY_KEY = "library";

// The external torrent client set from the web app; same shape as [clients.*].
export const DownloadsOverlay = v.object({
  kind: v.picklist(["transmission", "qbittorrent"]),
  url: v.string(),
  user: v.optional(v.string()),
  pass: v.optional(v.string()),
  download_dir: v.optional(v.string()),
});
export type DownloadsOverlay = v.InferOutput<typeof DownloadsOverlay>;
export const DOWNLOADS_KEY = "downloads";

// Quality profiles and the default set from the web app; same shapes as
// [quality.profiles.*] and quality.profile. Ids are file-name safe so a profile can
// be typed on the CLI (`get --quality <id>`) as well.
export const PROFILE_ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;
export const QualityOverlay = v.object({
  profile: v.optional(v.string()),
  profiles: v.record(v.pipe(v.string(), v.regex(PROFILE_ID, "profile id")), ProfileLayer),
});
export type QualityOverlay = v.InferOutput<typeof QualityOverlay>;
export const QUALITY_KEY = "quality";
