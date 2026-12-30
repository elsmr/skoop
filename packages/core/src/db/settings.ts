import { and, eq, inArray, isNull } from "drizzle-orm";
import * as v from "valibot";
import type { IndexerSpec } from "@skoop/contract";
import type { Db } from "./index";
import { downloads, type IndexerRow, indexers, settings } from "./schema";
import { attempt, type R } from "@skoop/std/result";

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

// The engine's downloads from before their folder was stored with each: they are
// in `dir`, wherever clients.builtin.download_dir points later.
export const placeDownloads = (db: Db, dir: string): R<void> =>
  attempt(SCOPE, () => {
    db.update(downloads)
      .set({ downloadDir: dir })
      .where(
        and(
          eq(downloads.client, "builtin"),
          isNull(downloads.downloadDir),
          inArray(downloads.state, ["downloading", "imported"]),
        ),
      )
      .run();
  });

export const CONFIG_KEY = "config";
export const TRACKERS_KEY = "trackers";
export const LIBRARY_KEY = "library";
export const CLIENTS_KEY = "clients";
export const QUALITY_KEY = "quality";
export const PLAYBACK_KEY = "playback";
