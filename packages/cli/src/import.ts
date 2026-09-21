import { resolve } from "node:path";
import {
  buildAdapters,
  createUser,
  effectiveLibrary,
  errAsync,
  fail,
  importProgress,
  libraryIds,
  lift,
  listUsers,
  okAsync,
  Player,
  type RA,
  traverse,
  USER_NAME,
  USER_NAME_MAX,
} from "@skoop/core";
import { type Command, type Ctx, EXIT, usage } from "./main";
import { c, mark } from "./style";

const SCOPE = "import";
const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;
const nameOk = (name: string) => USER_NAME.test(name) && name.length <= USER_NAME_MAX;

const libraries = (ctx: Ctx, player: Player.Libraries): RA<string[]> =>
  lift(effectiveLibrary(ctx.config, ctx.db)).andThen((lib) =>
    player.libraries().map((found) =>
      found.flatMap(({ kind, paths }) => {
        const root = resolve(kind === "movie" ? lib.movies : lib.shows);
        return paths.map((path) =>
          resolve(path) === root
            ? `${mark.ok} ${path} is your ${kind}s root`
            : `${mark.warn} ${path} holds ${kind}s in the player but is not your root; move its contents into ${root} and run skoop organize`,
        );
      }),
    ),
  );

const users = (ctx: Ctx, player: Player.Users, dry: boolean): RA<string[]> =>
  lift(listUsers(ctx.db)).andThen((have) =>
    player.users().andThen((found) =>
      traverse(found, (u) => {
        if (have.some((h) => same(h.name, u.name))) return okAsync(`${mark.same} ${u.name} already exists`);
        if (!nameOk(u.name))
          return okAsync(
            `${mark.skip} ${u.name}: letters, digits, . _ - only (${USER_NAME_MAX} at most); create by hand`,
          );
        const role = u.admin ? "manager" : "viewer";
        return dry
          ? okAsync(`${mark.ask} ${u.name} would be created as ${role}`)
          : lift(createUser(ctx.db, { name: u.name, role })).map(() => `${mark.ok} ${u.name} created as ${role}`);
      }),
    ),
  );

const progress = (ctx: Ctx, player: Player.Users & Player.Progress, dry: boolean): RA<string[]> =>
  lift(effectiveLibrary(ctx.config, ctx.db))
    .andThen(libraryIds)
    .andThen((inLibrary) =>
      lift(listUsers(ctx.db)).andThen((have) =>
        player.users().andThen((found) =>
          traverse(found, (u) => {
            const local = have.find((h) => same(h.name, u.name));
            if (!local && (!dry || !nameOk(u.name)))
              return okAsync(`${mark.skip} ${u.name}: no skoop user of that name`);
            return player.progress(u.id).andThen((rows) => {
              const kept = rows.filter((r) => inLibrary.has(r.imdbId));
              const dropped = rows.length - kept.length;
              const tail = dropped ? c.dim(` (${dropped} not in your library, skipped)`) : "";
              return !local || dry
                ? okAsync(`${mark.ask} ${u.name}: ${kept.length} rows would be imported${tail}`)
                : lift(importProgress(ctx.db, local.id, kept)).map(
                    (n) =>
                      `${mark.ok} ${u.name}: ${n} rows imported${n < kept.length ? c.dim(` (${kept.length - n} already in skoop)`) : ""}${tail}`,
                  );
            });
          }),
        ),
      ),
    );

const section = (title: string, lines: string[]) => [c.bold(title), ...lines.map((l) => `  ${l}`), ""];

export const import_: Command = {
  name: "import",
  summary: "bring users and watch state over from your media player, once",
  args: "player",
  description:
    "Reads the configured player (Jellyfin) and copies what skoop can hold: its users become skoop users without a password (admins as managers, the rest as viewers), and each user's positions and watched marks land on the titles that are in your library. Rows a user already has in skoop are left alone, so running it again is safe. Library folders are compared with yours and reported, not changed.",
  options: {
    "dry-run": { type: "boolean", short: "n", default: false, description: "print what would happen, write nothing" },
  },
  examples: ["skoop import player --dry-run", "skoop import player"],
  run: (ctx) => {
    if (ctx.positionals[0] !== "player") return errAsync(usage("expected: skoop import player"));
    const dry = ctx.flags["dry-run"] === true;
    const player = buildAdapters(ctx.config).players.find((p) => Player.hasUsers(p) || Player.hasLibraries(p));
    if (!player) return errAsync(fail(SCOPE, "no configured player can be imported from (Jellyfin can; Plex not yet)"));
    // In order: progress needs the users the previous step created.
    const steps: (() => RA<string[]>)[] = [
      () => (Player.hasLibraries(player) ? libraries(ctx, player).map((ls) => section("Libraries", ls)) : okAsync([])),
      () => (Player.hasUsers(player) ? users(ctx, player, dry).map((ls) => section("Users", ls)) : okAsync([])),
      () =>
        Player.hasUsers(player) && Player.hasProgress(player)
          ? progress(ctx, player, dry).map((ls) => section("Watch state", ls))
          : okAsync([]),
    ];
    return traverse(steps, (s) => s()).map((out) => {
      console.log(out.flat().join("\n"));
      if (!dry) console.log(c.dim("Imported users have no password yet: set one for each under Settings → Users."));
      return EXIT.ok;
    });
  },
};
