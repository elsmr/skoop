import { attemptAsync, errAsync, isImdbId, type MediaItem, okAsync, type RA } from "@skoop/contract";
import { BUILTIN, effectiveQuality, namedProfile, paths, type Profile, splitQuery } from "@skoop/core";
import { resolveItem } from "./download";
import { type Command, type Ctx, EXIT, flag, type Option, pipelineOf, print, usage } from "./main";
import { c, titled } from "./style";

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

// Web-saved profiles count as much as [quality.profiles] in config.toml.
const effective = (ctx: Ctx) =>
  effectiveQuality(ctx.config, ctx.db).unwrapOr({ quality: ctx.config.quality, profiles: ctx.config.quality.profiles });

const listProfiles = (ctx: Ctx): number => {
  const { quality: q, profiles } = effective(ctx);
  const names = [...Object.keys(BUILTIN), ...Object.keys(profiles)];
  const active = q.profile ?? "uhd";
  print(ctx.json, { active, profiles: names, titles: ctx.config.titles }, () =>
    [
      ...names.map((n) => `${n === active ? c.green("●") : c.dim("○")} ${n}${BUILTIN[n] ? c.dim("  builtin") : ""}`),
      ...(Object.keys(ctx.config.titles).length
        ? ["", c.dim("pinned titles:"), ...Object.entries(ctx.config.titles).map(([id, t]) => `  ${id}  ${t.quality}`)]
        : []),
    ].join("\n"),
  );
  return EXIT.ok;
};

const unknown = (ctx: Ctx, name: string) =>
  usage(
    `unknown profile '${name}' (have: ${[...Object.keys(BUILTIN), ...Object.keys(effective(ctx).profiles)].join(", ")})`,
  );

const showProfile = (ctx: Ctx, name: string): RA<number> => {
  const p = namedProfile(name, effective(ctx).profiles);
  if (!p) return errAsync(unknown(ctx, name));
  print(ctx.json, { name, profile: p }, () => `${c.bold(name)}\n${describe(p)}`);
  return okAsync(EXIT.ok);
};

// Only the [titles.<id>] section is touched: replaced in place when present,
// appended otherwise. Comments and everything else stay as written.
const setTitle = (toml: string, imdbId: string, profile: string | undefined): string => {
  const section = new RegExp(`\\n?\\[titles\\.${imdbId}\\]\\n(?:[^\\[\\n][^\\n]*\\n?)*`, "g");
  const without = toml
    .replace(section, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();
  return profile ? `${without}\n\n[titles.${imdbId}]\nquality = ${JSON.stringify(profile)}\n` : `${without}\n`;
};

const pin = (ctx: Ctx, item: MediaItem, profile: string | undefined): RA<number> => {
  if (profile && !namedProfile(profile, effective(ctx).profiles)) return errAsync(unknown(ctx, profile));
  return attemptAsync("quality", Bun.file(paths.configFile).text())
    .andThen((toml) => attemptAsync("quality", Bun.write(paths.configFile, setTitle(toml, item.imdbId, profile))))
    .map(() => {
      const label = `${titled(item)} · ${item.imdbId}`;
      console.log(profile ? `${label} → profile ${c.bold(profile)}` : `${label} → default profile`);
      return EXIT.ok;
    });
};

const titleOf = (ctx: Ctx, words: string[]): RA<MediaItem> => {
  const id = flag(ctx, "imdb");
  if (id !== undefined) {
    if (!isImdbId(id)) return errAsync(usage(`--imdb expects ttNNNNNNN, got ${id}`));
    return pipelineOf(ctx)
      .meta.get(id)
      .andThen((item) => (item ? okAsync(item) : errAsync(usage(`${id} not found`))));
  }
  if (words.length === 0) return errAsync(usage("give a title or --imdb"));
  const q = splitQuery(words.join(" "));
  return resolveItem(pipelineOf(ctx), ctx, q.title, q.year);
};

const byImdb: Record<string, Option> = {
  imdb: { type: "string", description: "the title by IMDb id instead of a search" },
};

const pinCmd: Command = {
  name: "pin",
  summary: "make every future get and follow of a title use this profile",
  args: "<title> <profile>",
  description: "Writes [titles.<imdb>] in config.toml; the rest of the file is left as written.",
  options: byImdb,
  examples: ["skoop quality pin 'quiet signal' hd", "skoop quality pin --imdb tt0000002 compact"],
  run: (ctx) => {
    const name = ctx.positionals.at(-1);
    if (name === undefined) return errAsync(usage("give a title and a profile"));
    return titleOf(ctx, ctx.positionals.slice(0, -1)).andThen((item) => pin(ctx, item, name));
  },
};

const unpinCmd: Command = {
  name: "unpin",
  summary: "let a title follow the default profile again",
  args: "<title>",
  options: byImdb,
  examples: ["skoop quality unpin 'quiet signal'", "skoop quality unpin --imdb tt0000002"],
  run: (ctx) => titleOf(ctx, ctx.positionals).andThen((item) => pin(ctx, item, undefined)),
};

export const quality: Command = {
  name: "quality",
  summary: "quality profiles: list them, show one, pin a title to one",
  args: "[profile]",
  description:
    "Without a name: builtin and your own profiles, the default marked, and pinned titles. With one: that profile's effective settings. Pick one per run with --quality on get and follow.",
  subcommands: [pinCmd, unpinCmd],
  examples: ["skoop quality", "skoop quality uhd", "skoop quality pin 'quiet signal' hd"],
  run: (ctx) => {
    const [name, ...more] = ctx.positionals;
    if (name === undefined) return okAsync(listProfiles(ctx));
    if (more.length)
      return errAsync(usage(`one profile at a time; to pin a title: skoop quality pin <title> <profile>`));
    return showProfile(ctx, name);
  },
};
