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

// What config.toml sets over every profile, which no profile shows. `movie` and `episode` are always there.
const over = ({ profile: _, profiles: __, movie, episode, ...rules }: Config["quality"]) => [
  ...Object.keys(rules),
  ...Object.entries({ movie, episode }).flatMap(([kind, l]) => (Object.keys(l).length ? [kind] : [])),
];

export const qualityView = (config: Config, db: Db): R<QualityView> =>
  saved(db).map((web) => {
    const mine = config.quality.profiles;
    const all = { ...web.profiles, ...mine };
    return {
      default: config.quality.profile
        ? { name: config.quality.profile, source: "config" }
        : web.profile
          ? { name: web.profile, source: "web" }
          : { name: DEFAULT_PROFILE, source: "default" },
      profiles: [...new Set([...Object.keys(BUILTIN), ...Object.keys(mine), ...Object.keys(web.profiles)])].map(
        (id) => ({
          id,
          label: all[id]?.label ?? BUILTIN_LABELS[id] ?? id,
          source: id in mine ? "config" : id in web.profiles ? "web" : "builtin",
          builtin: id in BUILTIN,
          layer: all[id],
          rules: namedProfile(id, all),
        }),
      ),
      over: over(config.quality),
    };
  });

// Nothing would fit such a window, or there could be no such count.
const impossible = ({ min_seeders = 0, bitrate = {} }: ProfileLayer) =>
  min_seeders < 0 || Object.values(bitrate).some(({ min = 0, max = Infinity }) => min < 0 || min >= max);

// The whole web overlay at once. Ids taken by config.toml are refused rather
// than silently hidden; one of a builtin takes its place. The default has to
// resolve against what will be in force, so a `base` loop or a deleted default
// fails here.
export const saveQuality = (config: Config, db: Db, p: QualityOverlay): R<QualityView> => {
  if (p.profile !== undefined && config.quality.profile !== undefined)
    return err(invalid("the default profile comes from config.toml; edit it there", "profile_from_config"));
  const taken = Object.keys(p.profiles).find((id) => id in config.quality.profiles);
  if (taken) return err(invalid(`'${taken}' is a config.toml profile`, "profile_from_config_named", { name: taken }));
  const wrong = Object.entries(p.profiles).find(([, l]) => impossible(l))?.[0];
  if (wrong)
    return err(
      invalid(
        `'${wrong}': numbers must not be negative, and a bitrate's min must be below its max`,
        "profile_numbers",
        {
          name: wrong,
        },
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
