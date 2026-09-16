import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { attemptAsync, errAsync, fail, okAsync, parseJson, paths, publicUrl, type RA, settle } from "@skoop/core";
import * as v from "valibot";
import { version as VERSION } from "../package.json";
import { type Command, type Ctx, EXIT, print, usage } from "./main";
import { c, mark } from "./style";

// Extensions are asset packs, not code: the binary serves what is in the
// directory. `web` is the only kind so far, and it is what `install` means.
const extensionsDir = paths.extensions;
const NAME = "web";
const webDir = paths.web;
const DEFAULT_REPO = "elsmr/skoop";

const Manifest = v.object({ name: v.string(), version: v.string(), source: v.string(), installedAt: v.string() });
type Manifest = v.InferOutput<typeof Manifest>;

// Same tag as the running binary: the pack and the API it talks to are
// released together, so there is no compatibility matrix to keep.
const releaseUrl = (repo: string) =>
  `https://github.com/${repo}/releases/download/v${VERSION}/skoop-${NAME}-${VERSION}.tar.gz`;

const fetchTo = (url: string, file: string): RA<string> =>
  attemptAsync("extension", fetch(url, { signal: AbortSignal.timeout(60_000), redirect: "follow" })).andThen((res) =>
    res.ok
      ? attemptAsync("extension", Bun.write(file, res)).map(() => file)
      : errAsync(
          fail(
            "extension",
            `${url}: HTTP ${res.status}${res.status === 404 ? " (no release for v" + VERSION + " yet?)" : ""}`,
          ),
        ),
  );

// Unpack somewhere private, check it looks like a web build, then swap it in.
const unpack = (archive: string, into: string): RA<void> =>
  attemptAsync("extension", mkdtemp(join(tmpdir(), "skoop-ext-")))
    .andThen((tmp) =>
      attemptAsync("extension", Bun.$`tar -xzf ${archive} -C ${tmp}`.quiet().nothrow())
        .andThen((out) =>
          out.exitCode === 0
            ? okAsync(tmp)
            : errAsync(fail("extension", `tar failed: ${out.stderr.toString().trim() || `exit ${out.exitCode}`}`)),
        )
        .andThen((dir) =>
          existsSync(join(dir, "index.html"))
            ? okAsync(dir)
            : errAsync(fail("extension", `${archive} has no index.html at its root; not a web build`)),
        ),
    )
    .andThen((tmp) =>
      attemptAsync("extension", rm(into, { recursive: true, force: true }))
        .andThen(() => attemptAsync("extension", mkdir(extensionsDir, { recursive: true })))
        .andThen(() => attemptAsync("extension", rename(tmp, into)))
        .orElse(() => attemptAsync("extension", Bun.$`cp -R ${tmp}/. ${into}/`.quiet()).map(() => undefined)),
    );

const writeManifest = (dir: string, m: Manifest): RA<Manifest> =>
  attemptAsync("extension", Bun.write(join(dir, "extension.json"), JSON.stringify(m, null, 2))).map(() => m);

const readManifest = (dir: string): RA<Manifest | undefined> =>
  attemptAsync("extension", Bun.file(join(dir, "extension.json")).text())
    .andThen((text) => parseJson("extension", Manifest, text))
    .map((m): Manifest | undefined => m)
    .orElse(() => okAsync(undefined));

const install = (ctx: Ctx, source: string): RA<number> => {
  const dir = webDir;
  const local = !/^https?:\/\//.test(source) && existsSync(source);
  const url = local ? source : /^https?:\/\//.test(source) ? source : releaseUrl(source);
  const archive = local
    ? okAsync(source)
    : attemptAsync("extension", mkdtemp(join(tmpdir(), "skoop-dl-"))).andThen((tmp) =>
        fetchTo(url, join(tmp, "pack.tar.gz")),
      );
  return archive
    .andThen((file) => unpack(file, dir))
    .andThen(() =>
      writeManifest(dir, { name: NAME, version: VERSION, source, installedAt: Temporal.Now.instant().toString() }),
    )
    .map((m) => {
      print(ctx.json, m, () =>
        [
          `${mark.ok} ${NAME} ${m.version} installed from ${source}`,
          `  ${c.dim("→")} ${dir}`,
          `  restart the daemon to serve it: ${c.bold("skoop service install")}  (then ${publicUrl(ctx.config)})`,
        ].join("\n"),
      );
      return EXIT.ok;
    });
};

const list = (ctx: Ctx): RA<number> =>
  attemptAsync("extension", readdir(extensionsDir))
    .orElse(() => okAsync<string[]>([]))
    .andThen((names) => settle(names.map((n) => readManifest(join(extensionsDir, n)).map((m) => ({ name: n, m })))))
    .map((found) => {
      const rows = found.map(({ name, m }) =>
        m
          ? `${mark.ok} ${name.padEnd(8)} ${m.version.padEnd(8)} ${c.dim(`${m.source} · ${m.installedAt.slice(0, 10)}`)}`
          : `${mark.warn} ${name.padEnd(8)} ${c.dim("no extension.json")}`,
      );
      print(
        ctx.json,
        found.map(({ name, m }) => ({ name, ...m })),
        () => (rows.length ? rows.join("\n") : c.dim(`nothing installed · skoop extension install`)),
      );
      return EXIT.ok;
    });

const remove = (ctx: Ctx, name: string): RA<number> => {
  const dir = join(extensionsDir, name);
  if (!existsSync(dir)) return errAsync(fail("extension", `no extension '${name}' in ${extensionsDir}`));
  return attemptAsync("extension", rm(dir, { recursive: true })).map(() => {
    print(ctx.json, { removed: name }, () => `${mark.ok} ${name} removed · restart the daemon to stop serving it`);
    return EXIT.ok;
  });
};

const update = (ctx: Ctx): RA<number> =>
  readManifest(webDir).andThen((m) =>
    m ? install(ctx, m.source) : errAsync(fail("extension", `${NAME} is not installed; skoop extension install`)),
  );

export const extension: Command = {
  name: "extension",
  aliases: ["ext"],
  summary: "install the web UI (an asset pack served by the daemon); list, update, remove",
  args: "install [owner/repo | url | file.tar.gz] | update | list | remove <name>",
  description: `install fetches skoop-web-<version>.tar.gz from the GitHub release matching this binary (default repo ${DEFAULT_REPO}) into ${extensionsDir}/web, or unpacks a local tarball / URL. The daemon serves it at / on daemon.listen once restarted; the JSON API at /api is always there. update re-installs from the same source for the current version.`,
  examples: [
    "skoop extension install",
    "skoop extension install someone/fork",
    "skoop extension install ./skoop-web-0.1.0.tar.gz",
    "skoop extension update",
    "skoop extension list",
    "skoop extension remove web",
  ],
  run: (ctx) => {
    const [action, arg] = ctx.positionals;
    switch (action) {
      case "install":
        return install(ctx, arg ?? DEFAULT_REPO);
      case "update":
        return update(ctx);
      case "list":
      case "ls":
        return list(ctx);
      case "remove":
      case "rm":
        return arg ? remove(ctx, arg) : errAsync(usage("usage: skoop extension remove <name>"));
      default:
        return errAsync(usage("usage: skoop extension install|update|list|remove"));
    }
  },
};
