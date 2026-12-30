import { type ProfileLayer, QualityOverlay, invalid, type QualityView } from "@skoop/contract";
import type { Config } from "../config";
import type { Db } from "../db";
import { getSetting, putSetting, QUALITY_KEY } from "../db/settings";
import { BUILTIN, BUILTIN_LABELS, DEFAULT_PROFILE, namedProfile, type QualityConfig } from "../vocabulary/quality";
import { err, type R } from "@skoop/std/result";

// Where a profile, or the default, comes from. config.toml is the operator's
// word: a profile named there hides a web one of the same id, and a default
// set there locks the picker.

const saved = (db: Db): R<QualityOverlay> =>
  getSetting(db, QUALITY_KEY, QualityOverlay).map((s) => s ?? { profiles: {} });

// What resolveProfile gets: config.toml profiles over web ones, and the
// default from whichever set it. Read on every use so a web change applies
// to the next search without a restart.
export const effectiveQuality = (
  config: Config,
  db: Db,
): R<{ quality: QualityConfig; profiles: Record<string, ProfileLayer> }> =>
  saved(db).map((web) => ({
    quality: { ...config.quality, profile: config.quality.profile ?? web.profile },
    profiles: { ...web.profiles, ...config.quality.profiles },
  }));

export const qualityView = (config: Config, db: Db): R<QualityView> =>
  saved(db).map((web) => {
    const fromConfig = new Set(Object.keys(config.quality.profiles));
    return {
      default: config.quality.profile
        ? { name: config.quality.profile, source: "config" }
        : web.profile
          ? { name: web.profile, source: "web" }
          : { name: DEFAULT_PROFILE, source: "default" },
      profiles: [
        ...Object.keys(BUILTIN).map((id) => ({ id, label: BUILTIN_LABELS[id] ?? id, source: "builtin" as const })),
        ...Object.entries(config.quality.profiles).map(([id, layer]) => ({
          id,
          label: layer.label ?? id,
          source: "config" as const,
          layer,
        })),
        ...Object.entries(web.profiles)
          .filter(([id]) => !fromConfig.has(id) && !(id in BUILTIN))
          .map(([id, layer]) => ({ id, label: layer.label ?? id, source: "web" as const, layer })),
      ],
    };
  });

// The whole web overlay at once. Ids taken by a builtin or config.toml are
// refused rather than silently hidden; the default has to resolve against
// what will be in force, so a `base` loop or a deleted default fails here.
export const saveQuality = (config: Config, db: Db, p: QualityOverlay): R<QualityView> => {
  if (p.profile !== undefined && config.quality.profile !== undefined)
    return err(invalid("the default profile comes from config.toml; edit it there", "profile_from_config"));
  const taken = Object.keys(p.profiles).find((id) => id in BUILTIN || id in config.quality.profiles);
  if (taken)
    return err(
      invalid(
        `'${taken}' is a ${taken in BUILTIN ? "builtin" : "config.toml"} profile`,
        taken in BUILTIN ? "profile_is_builtin" : "profile_from_config_named",
        { name: taken },
      ),
    );
  const all = { ...p.profiles, ...config.quality.profiles };
  // A pinned title could no longer be downloaded without its profile.
  const pinned = effectiveQuality(config, db)
    .map(({ profiles }) =>
      Object.values(config.titles).flatMap((t) => (namedProfile(t.quality, profiles) ? [t.quality] : [])),
    )
    .unwrapOr([]);
  const unresolved = [...Object.keys(p.profiles), ...(p.profile === undefined ? [] : [p.profile]), ...pinned].find(
    (id) => !namedProfile(id, all),
  );
  if (unresolved)
    return err(
      invalid(`'${unresolved}' does not resolve: unknown name or a base loop`, "profile_unresolved", {
        name: unresolved,
      }),
    );
  return putSetting(db, QUALITY_KEY, p).andThen(() => qualityView(config, db));
};
