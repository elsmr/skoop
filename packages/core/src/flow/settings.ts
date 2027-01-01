import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  AbsolutePath,
  invalid,
  SettingsPatch,
  type SettingsPatch as Patch,
  type SettingsView,
  type SettingView,
} from "@skoop/contract";
import * as v from "valibot";
import {
  applyEnv,
  checkConfig,
  type Config,
  type ConfigIssue,
  ConfigSchema,
  getPath,
  holdsLogin,
  isTable,
  listenPort,
  parseConfig,
  paths,
  setPath,
  type Sources,
  type Table,
  withoutLogin,
  withRootPatterns,
} from "../config";
import type { Db } from "../db";
import { CONFIG_KEY, getSetting, putSetting } from "../db/settings";
import { log } from "../log";
import { validateTemplate } from "../vocabulary/naming";
import { namedProfile } from "../vocabulary/quality";
import { samePath } from "../plan/disk";
import { effectiveLibrary, usableDir } from "./library";
import { effectiveQuality } from "./quality";
import { attempt, err, lift, okAsync, type R, type RA, Result, traverse } from "@skoop/std/result";

// Every key of config.toml, settable from the app. What is saved lies under
// config.toml, which lies under SKOOP_*, and the three are parsed as one.

// ---- the keys --------------------------------------------------------------

const isSchema = (x: unknown): x is v.GenericSchema =>
  typeof x === "object" && x !== null && "kind" in x && x.kind === "schema";

type Key = { path: string[]; fallback?: unknown };

const walk = (schema: v.GenericSchema, path: string[] = [], fallback?: unknown): Key[] => {
  if ("wrapped" in schema && isSchema(schema.wrapped))
    return walk(schema.wrapped, path, "default" in schema ? schema.default : undefined);
  if (schema.type === "strict_object" && "entries" in schema && isTable(schema.entries))
    return Object.entries(schema.entries).flatMap(([k, s]) => (isSchema(s) ? walk(s, [...path, k]) : []));
  if (schema.type === "record" && "value" in schema && isSchema(schema.value)) {
    const inside = walk(schema.value, [...path, "*"]);
    if (inside.length > 1 || inside[0]?.path.at(-1) !== "*") return inside;
  }
  return [{ path, fallback }];
};

// `*` is any name: titles.*.quality.
const covers = (pattern: string[], path: string[]) =>
  pattern.length <= path.length && pattern.every((p, i) => p === "*" || p === path[i]);
const split = (key: string) => key.split(".");

// Not here, and why.
export const ELSEWHERE: Record<string, string> = {
  library: "PUT /api/settings/library, which makes the folders",
  quality: "PUT /api/settings/quality, in a profile; over every profile in config.toml only",
  "clients.transmission": "PUT /api/settings/clients, which tests it first",
  "clients.qbittorrent": "PUT /api/settings/clients, which tests it first",
  "enrich.subtitles.opensubtitles.user": "gone; the schema keeps it so that an old config loads",
  "enrich.subtitles.opensubtitles.pass": "gone; the schema keeps it so that an old config loads",
  indexers: "/api/indexers and /api/settings/trackers",
  playback: "PUT /api/settings/playback",
};
const elsewhere = (path: string[]) => Object.entries(ELSEWHERE).find(([k]) => covers(split(k), path))?.[1];

const ALL = walk(ConfigSchema);
export const SETTINGS = ALL.filter((k) => elsewhere(k.path) === undefined);

// By name, so a key added later is hidden without anyone thinking of it.
const isSecret = (path: string[]) => /(^|_)(key|token|secret|pass|password)$/.test(path.at(-1) ?? "");

// Read from `config` at each use, so a change counts at once. Every other key
// keeps the value the daemon started with until it starts again: nothing runs
// on half a change, and a key missing here is only slower to apply.
const LIVE = [
  "handoff",
  "naming",
  "titles",
  "disk",
  "metadata",
  "players",
  "enrich.deadline_days",
  "enrich.subtitles",
  "enrich.trickplay",
  "enrich.skips",
  "enrich.subtitle_timing",
  "follow",
  "cast",
  "clients.builtin.per_drive",
].map(split);
const isLive = (path: string[]) => LIVE.some((l) => covers(l, path));

// ---- what a save refuses beyond the schema ---------------------------------

// Numbers are whole and 0 to 1,000,000 unless they are here.
const FRACTIONS = [/^handoff\.seed_ratio$/, /^disk\.min_free_gb$/];
const RANGES: Record<string, [number, number]> = {
  // 0 never stops passing; past 24 days setInterval wraps around to that too.
  "daemon.reconcile_min": [1, 10_080],
  // A sign-in that is over at once keeps out the one who would set it right.
  "auth.session_days": [1, 3_650],
  "auth.refresh_days": [1, 3_650],
  "auth.access_minutes": [1, 1_440],
  "auth.media_hours": [1, 720],
  "follow.check_hours": [1, 8_760],
  "clients.builtin.listen_port": [1, 65_535],
  "enrich.trickplay.interval": [1, 3_600],
  "enrich.trickplay.width": [16, 3_840],
  "enrich.trickplay.tile": [1, 100],
  "enrich.trickplay.quality": [2, 31],
};

const refused = (key: string, why: string) => invalid(`${key}: ${why}`, "setting_refused", { key });

const webUrl = (s: string) => {
  const url = URL.canParse(s) ? new URL(s) : undefined;
  if (!url || !/^https?:$/.test(url.protocol)) return "must be an http(s) URL";
  return holdsLogin(s) ? "must not hold a password" : undefined;
};

const bindable = (hostname: string, port: number): R<void> =>
  attempt("settings", () => Bun.serve({ hostname, port, fetch: () => new Response() })).map(
    (s) => void s.stop(true).catch(() => {}),
  );

// `running` is this daemon's, whose own ports are taken by itself.
const listenWhy = (listen: string, next: Config, running: Config): string | undefined => {
  const [, host, digits] = /^([^:\s]*):(\d{1,5})$/.exec(listen) ?? [];
  const port = Number(digits);
  // It may mean ::1 only, where nothing else here looks for Skoop.
  if (host === "localhost") return "must be an IP address; for this computer only, 127.0.0.1";
  if (host === undefined || !(port >= 1 && port <= 65_535)) return "must be host:port, like 0.0.0.0:5700";
  if (port === next.clients.builtin.listen_port) return "is the port torrents use";
  return bindable(host || "127.0.0.1", port === listenPort(running) ? 0 : port).match(
    () => undefined,
    (f) => `cannot listen there: ${f.message}`,
  );
};

// The port the engine picked for itself, and holds while this runs.
const enginePort = () =>
  attempt("settings", () => Number(readFileSync(join(paths.dataDir, "peer-port"), "utf8"))).unwrapOr(undefined);

type Checked = { key: string; value: unknown; next: Config; running: Config; db: Db };

const why = ({ key, value, next, running, db }: Checked): string | undefined => {
  const path = split(key);
  const name = path.at(-1) ?? "";
  if (typeof value === "number") {
    const [min, max] = RANGES[key] ?? [0, 1_000_000];
    if (!(value >= min && value <= max)) return `must be ${min} to ${max}`;
    if (!Number.isInteger(value) && !FRACTIONS.some((f) => f.test(key))) return "must be a whole number";
  }
  if (key === "daemon.listen" && typeof value === "string") return listenWhy(value, next, running);
  if (key === "daemon.origins" && Array.isArray(value))
    return value.length
      ? value.map((o) => webUrl(String(o))).find((x) => x !== undefined)
      : "must name an address; with none, every host would be refused";
  if (key === "clients.builtin.listen_port") {
    const port = Number(value);
    if (port === listenPort(next)) return "is the port Skoop itself listens on";
    return port === running.clients.builtin.listen_port || port === enginePort()
      ? undefined
      : bindable("0.0.0.0", port).match(
          () => undefined,
          () => "is taken",
        );
  }
  if (/(^|_)url$/.test(name)) return webUrl(String(value));
  if (key === "naming.movie" || key === "naming.episode")
    return attempt("settings", () =>
      validateTemplate(String(value), key === "naming.movie" ? "movie" : "episode"),
    ).match(
      (sample) => (sample.endsWith(".mkv") ? undefined : "must end in .{ext}"),
      (f) => f.message,
    );
  if (key === "disk.save_movies_to" || key === "disk.save_series_to")
    return effectiveLibrary(next, db).match(
      (library) => {
        const roots = key === "disk.save_movies_to" ? library.movies : library.series;
        return roots.some((root) => samePath(root, String(value)))
          ? undefined
          : `must be one of the library folders: ${roots.join(", ")}`;
      },
      (f) => f.message,
    );
  if (path[0] === "titles") {
    if (!/^tt\d+$/.test(path[1] ?? "")) return "must be under an IMDb id, like titles.tt0000001.quality";
    return effectiveQuality(next, db).match(
      ({ profiles }) => (namedProfile(String(value), profiles) ? undefined : `no quality profile '${String(value)}'`),
      (f) => f.message,
    );
  }
  return undefined;
};

// ---- the store -------------------------------------------------------------

type Saved = Record<string, unknown>;

const shown = (value: unknown) => (typeof value === "string" ? withoutLogin(value) : value);

// Whether the operator's word covers `path`, a value in place of a whole table included.
const settled = (table: Table, [head = "", ...rest]: string[]): boolean => {
  const child = Object.hasOwn(table, head) ? table[head] : undefined;
  return child !== undefined && (rest.length === 0 || !isTable(child) || settled(child, rest));
};

const under = (operator: Table, saved: Saved): Table =>
  Object.entries(saved).reduce<Table>(
    (acc, [key, value]) => (settled(operator, split(key)) ? acc : setPath(acc, split(key), value)),
    operator,
  );

// What was saved can stop parsing: a newer version is stricter, or config.toml
// now holds the other half. A block goes as a whole, since auth.oidc without its
// groups would let in more people than were meant to.
const usable = (operator: Table, saved: Saved): Saved => {
  const issues = (some: Saved) =>
    checkConfig(under(operator, some)).match(
      () => 0,
      (e) => e.length,
    );
  if (issues(saved) === 0) return saved;
  const blocks = Object.groupBy(Object.entries(saved), ([key]) => split(key).slice(0, 2).join("."));
  // Not "is valid": the environment may hold only a secret whose other half is saved here.
  const fits = Object.keys(blocks)
    .toSorted()
    .reduce<Saved>((acc, block) => {
      const more = { ...acc, ...Object.fromEntries(blocks[block] ?? []) };
      return issues(more) <= issues(acc) ? more : acc;
    }, {});
  const kept = issues(fits) === 0 ? fits : {};
  log.warn("saved settings left out: they are no longer valid; set them again in the app", {
    keys: Object.keys(saved).filter((k) => !(k in kept)),
  });
  return kept;
};

// Rules over every profile, which the app once saved here. It has no field for
// them, so in force they would change what is picked with nothing to show it.
const withoutQuality = (db: Db, saved: Saved): Saved => {
  const kept = Object.fromEntries(Object.entries(saved).filter(([key]) => split(key)[0] !== "quality"));
  const gone = Object.keys(saved).filter((key) => !(key in kept));
  if (gone.length === 0) return saved;
  log.warn("quality rules saved over every profile are dropped: set them in a profile", {
    rules: Object.fromEntries(gone.map((key) => [key, saved[key]])),
  });
  putSetting(db, CONFIG_KEY, kept).mapErr(log.failure);
  return kept;
};

const pick = (saved: Saved, live: boolean): Saved =>
  Object.fromEntries(Object.entries(saved).filter(([key]) => isLive(split(key)) === live));

// The variable a value came from: its own, or one holding a table around it as JSON.
const variable = (env: Sources["env"], path: string[]): string | undefined =>
  path
    .map((_, i) => `SKOOP_${path.slice(0, path.length - i).join("__")}`.toUpperCase())
    .flatMap((name) => Object.keys(env).filter((k) => k.toUpperCase() === name && env[k] !== undefined))[0];

// Names for `*`, from what is set.
const expand = (table: Table, pattern: string[], done: string[] = []): string[][] => {
  const [head, ...rest] = pattern;
  if (head === undefined) return [done];
  if (head !== "*") return expand(table, rest, [...done, head]);
  const at = getPath(table, done);
  return isTable(at) ? Object.keys(at).flatMap((k) => expand(table, rest, [...done, k])) : [];
};

export type Settings = {
  // Always what is in force: read from it at each use, and a save counts.
  config: Config;
  view: () => SettingsView;
  // `vet` hears what would be in force, once everything here lets it through.
  save: (patch: Patch, vet?: (next: Config) => RA<unknown>) => RA<SettingsView>;
};

export const openSettings = (sources: Sources, db: Db): R<Settings> => {
  const operator = withRootPatterns(applyEnv(sources.file, sources.env));
  const fromEnv = applyEnv({}, sources.env);
  return Result.combine([
    parseConfig({}),
    getSetting(db, CONFIG_KEY, SettingsPatch).map((s) => usable(operator, withoutQuality(db, s ?? {}))),
  ]).andThen(([defaults, boot]) =>
    parseConfig(under(operator, boot)).map((initial): Settings => {
      const state = { saved: boot, config: initial };
      const config = new Proxy(initial, {
        get: (_, section) => Reflect.get(state.config, section),
      });

      const entry = ({ path, fallback }: Key): SettingView => {
        const key = path.join(".");
        const locked = settled(operator, path);
        const env = locked && settled(fromEnv, path);
        const value = locked ? getPath(operator, path) : state.saved[key];
        const computed = getPath(defaults, path);
        const byDefault = fallback ?? (typeof computed === "object" ? undefined : computed);
        const secret = isSecret(path);
        return {
          key,
          ...(!secret && { value: shown(value ?? byDefault), default: byDefault }),
          source: env ? "env" : locked ? "config" : value === undefined ? "default" : "web",
          locked,
          ...(locked && { where: env ? variable(sources.env, path) : sources.path }),
          secret,
          set: (value ?? byDefault) !== undefined,
          restart: !isLive(path),
          pending: !locked && !isLive(path) && !Bun.deepEquals(value, boot[key]),
        };
      };
      const view = (): SettingsView => {
        const table = under(operator, state.saved);
        return {
          settings: SETTINGS.flatMap((k) => expand(table, k.path).map((path) => entry({ ...k, path }))),
        };
      };

      const keyWhy = (key: string, value: unknown) => {
        const path = split(key);
        const other = elsewhere(path);
        if (!SETTINGS.some((k) => k.path.length === path.length && covers(k.path, path)))
          return invalid(other ? `${key} is not set here: ${other}` : `no setting '${key}'`, "setting_unknown", {
            key,
          });
        if (settled(operator, path)) {
          const where = (settled(fromEnv, path) && variable(sources.env, path)) || sources.path;
          return invalid(`${key} is set in ${where}; change it there`, "setting_locked", { key, where });
        }
        // Checked here because the schema's own message would quote it.
        if (isSecret(path) && value !== null && (typeof value !== "string" || value === ""))
          return refused(key, "must be text");
        return undefined;
      };
      // Whoever can change where a saved secret goes could read it at the other end.
      const sentElsewhere = (key: string, patch: Patch) => {
        const path = split(key);
        const had = state.saved[key];
        if (!/^(url|issuer)$/.test(path.at(-1) ?? "") || had === undefined || had === patch[key]) return undefined;
        const block = `${path.slice(0, -1).join(".")}.`;
        const secret = Object.keys(state.saved).find(
          (k) => k.startsWith(block) && isSecret(split(k)) && patch[k] === undefined,
        );
        return secret && refused(secret, `is needed again when ${key} changes`);
      };

      type Plan = { saved: Saved; config: Config; next: Config };
      const plan = (patch: Patch): R<Plan> => {
        const merged = Object.fromEntries(
          Object.entries({ ...state.saved, ...patch }).filter(([, value]) => value !== null),
        );
        const told = ([issue]: ConfigIssue[]) => refused(issue?.key ?? "", issue?.why ?? "is not valid");
        return checkConfig(under(operator, merged))
          .mapErr(told)
          .andThen((next) =>
            checkConfig(under(operator, { ...pick(boot, false), ...pick(merged, true) }))
              .mapErr(told)
              .map((now) => ({ saved: merged, config: now, next })),
          );
      };

      const save: Settings["save"] = (patch, vet = () => okAsync(undefined)) => {
        const entries = Object.entries(patch);
        const bad = () =>
          entries.map(([key, value]) => keyWhy(key, value) ?? sentElsewhere(key, patch)).find((f) => f !== undefined);
        const refusedNow = bad();
        if (refusedNow) return lift(err(refusedNow));
        const given = entries.filter(([, value]) => value !== null);
        return lift(plan(patch))
          .andThen(({ next }) => {
            const wrong = given.flatMap(([key, value]) => {
              const w = why({ key, value, next, running: state.config, db });
              return w === undefined ? [] : [refused(key, w)];
            })[0];
            return wrong ? lift(err(wrong)) : vet(next);
          })
          .andThen(() =>
            traverse(
              given.flatMap(([key, value]) => (key === "clients.builtin.download_dir" ? [value] : [])),
              (dir) =>
                v.is(AbsolutePath, dir) && dir === dir.trim()
                  ? usableDir(dir)
                  : lift(err(refused("clients.builtin.download_dir", "must be an absolute path"))),
            ),
          )
          .andThen(() => {
            // Again, on what is saved by now: another save may have finished in between.
            const since = bad();
            const planned: R<Plan> = since ? err(since) : plan(patch);
            return lift(
              planned.andThen((next) =>
                putSetting(db, CONFIG_KEY, next.saved).map(() => {
                  state.saved = next.saved;
                  state.config = next.config;
                  log.info("settings saved", { keys: Object.keys(patch) });
                  return view();
                }),
              ),
            );
          });
      };
      return { config, view, save };
    }),
  );
};
