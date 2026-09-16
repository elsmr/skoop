import {
  attemptAsync,
  BUILTIN,
  errAsync,
  isImdbId,
  type MediaItem,
  namedProfile,
  okAsync,
  paths,
  type Profile,
  type RA,
  splitQuery,
} from "@skoop/core";
import { resolveItem } from "./get";
import { type Command, type Ctx, EXIT, flag, pipelineOf, print, usage } from "./main";
import { c } from "./style";

const describe = (p: Profile) =>
  [
    `resolutions  ${p.resolutions.join(" > ")}`,
    `hdr          ${p.hdr.join(" > ")}`,
    `sources      ${p.sources.join(" > ")}`,
    `codecs       ${p.codecs.join(" > ")}`,
    `audio        ${p.audio.join(", ") || c.dim("any")}`,
    `bitrate      ${Object.entries(p.bitrate)
      .map(([r, w]) => `${r} ${w.min}–${w.max} Mbps`)
      .join("  ")}`,
    `min_seeders  ${p.min_seeders}`,
    `reject       ${p.reject.join(" ")}`,
  ].join("\n");

const listProfiles = (ctx: Ctx): number => {
  const names = [...Object.keys(BUILTIN), ...Object.keys(ctx.config.profiles)];
  const active = ctx.config.quality.profile ?? "uhd";
  print(ctx.json, { active, profiles: names, titles: ctx.config.titles }, () =>
    [
      ...names.map((n) => `${n === active ? c.green("●") : c.dim("○")} ${n}${BUILTIN[n] ? c.dim("  builtin") : ""}`),
      ...(Object.keys(ctx.config.titles).length
        ? ["", c.dim("pinned titles:"), ...Object.entries(ctx.config.titles).map(([id, t]) => `  ${id}  ${t.profile}`)]
        : []),
    ].join("\n"),
  );
  return EXIT.ok;
};

const showProfile = (ctx: Ctx, name: string): number => {
  const p = namedProfile(name, ctx.config.profiles);
  if (!p) {
    console.error(`unknown profile '${name}'`);
    return EXIT.failure;
  }
  print(ctx.json, { name, profile: p }, () => `${c.bold(name)}\n${describe(p)}`);
  return EXIT.ok;
};

// Only the [titles.<id>] section is touched: replaced in place when present,
// appended otherwise. Comments and everything else stay as written.
const setTitle = (toml: string, imdbId: string, profile: string | undefined): string => {
  const section = new RegExp(`\\n?\\[titles\\.${imdbId}\\]\\n(?:[^\\[\\n][^\\n]*\\n?)*`, "g");
  const without = toml
    .replace(section, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
  return profile ? `${without}\n\n[titles.${imdbId}]\nprofile = ${JSON.stringify(profile)}\n` : `${without}\n`;
};

const pin = (ctx: Ctx, item: MediaItem, profile: string | undefined): RA<number> => {
  if (profile && !namedProfile(profile, ctx.config.profiles))
    return errAsync(usage(`unknown profile '${profile}' (builtin: ${Object.keys(BUILTIN).join(", ")})`));
  return attemptAsync("profile", Bun.file(paths.configFile).text())
    .andThen((toml) => attemptAsync("profile", Bun.write(paths.configFile, setTitle(toml, item.imdbId, profile))))
    .map(() => {
      const label = `${item.title}${item.year ? ` (${item.year})` : ""} · ${item.imdbId}`;
      console.log(profile ? `${label} → profile ${c.bold(profile)}` : `${label} → default profile`);
      return EXIT.ok;
    });
};

export const profile: Command = {
  name: "profile",
  summary: "list quality profiles, show one, or pin a title to one",
  args: "[name | <title> <name|default>]",
  description:
    "No arguments: list builtin and user profiles and pinned titles. One argument: show a profile's effective settings. Title plus profile: pin that title in [titles.<imdb>] of config.toml so every future get uses it; `default` unpins.",
  options: {
    imdb: { type: "string", description: "pin by IMDb id instead of a title search" },
  },
  examples: [
    "skoop profile",
    "skoop profile uhd",
    "skoop profile 'quiet signal' hd",
    "skoop profile --imdb tt0000002 default",
  ],
  run: (ctx) => {
    const id = flag(ctx, "imdb");
    const args = ctx.positionals;
    if (id !== undefined) {
      if (!isImdbId(id)) return errAsync(usage(`--imdb expects ttNNNNNNN, got ${id}`));
      const [name] = args;
      if (!name) return errAsync(usage("give a profile name or `default`"));
      return pipelineOf(ctx)
        .meta.get(id)
        .andThen((item) => (item ? okAsync(item) : errAsync(usage(`${id} not found`))))
        .andThen((item) => pin(ctx, item, name === "default" ? undefined : name));
    }
    const [first, ...rest] = args;
    if (first === undefined) return okAsync(listProfiles(ctx));
    if (rest.length === 0 && namedProfile(first, ctx.config.profiles)) return okAsync(showProfile(ctx, first));
    const name = rest.at(-1);
    if (name === undefined)
      return errAsync(usage(`unknown profile '${first}'; to pin a title: skoop profile <title> <profile>`));
    const query = [first, ...rest.slice(0, -1)].join(" ");
    const q = splitQuery(query);
    return resolveItem(pipelineOf(ctx), ctx, q.title, q.year).andThen((item) =>
      pin(ctx, item, name === "default" ? undefined : name),
    );
  },
};
