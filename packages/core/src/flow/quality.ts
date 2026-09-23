import type { Config, ProfileLayer } from "../config";
import type { Db } from "../db";
import { getSetting, QUALITY_KEY, QualityOverlay } from "../db/settings";
import type { R } from "../result";
import { BUILTIN, BUILTIN_LABELS, DEFAULT_PROFILE, type QualityConfig } from "../vocabulary/quality";

// Where a profile, or the default, comes from. config.toml is the operator's
// word: a profile named there hides a web one of the same id, and a default
// set there locks the picker.
export type QualitySource = "builtin" | "config" | "web";
export type QualityView = {
  default: { name: string; source: QualitySource | "default" };
  profiles: { id: string; label: string; source: QualitySource; layer?: ProfileLayer }[];
};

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
