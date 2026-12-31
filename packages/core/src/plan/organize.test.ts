import { afterEach, expect, mock, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import { mkdir, mkdtemp, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { rmSync } from "node:fs";
import { dirname, join } from "node:path";
import type { MediaItem, MetadataService } from "@skoop/contract";
import { unwrap } from "../test";
import { templatesFrom } from "../vocabulary/naming";
import { apply, CONFLICT, type Proposal, proposeAll, scan } from "./organize";
import { okAsync } from "@skoop/std/result";

afterEach(() => mock.restore());

const movie: MediaItem = { imdbId: "tt0000001", kind: "movie", title: "Harbor Lights", year: 2017, ids: {} };
const meta: MetadataService = {
  search: () => okAsync([movie]),
  get: () => okAsync(movie),
  fresh: () => okAsync(movie),
  episodes: () => okAsync([]),
};

const setup = async () => {
  const root = await mkdtemp(join(tmpdir(), "skoop-"));
  const lib = {
    movies: join(root, "Movies"),
    series: join(root, "Shows"),
    templates: templatesFrom({ preset: "jellyfin" }),
  };
  await mkdir(lib.movies, { recursive: true });
  await mkdir(lib.series, { recursive: true });
  return { root, lib };
};

const run = async (lib: Awaited<ReturnType<typeof setup>>["lib"], decide: (p: Proposal) => Proposal = (p) => p) => {
  const entries = unwrap(await scan(lib.movies, "movie"));
  const proposals = unwrap(await proposeAll(lib.templates, meta, entries)).map(decide);
  const todo = proposals.filter(
    (p) => (p.verified && (p.moves.length > 0 || p.resolutions.length > 0)) || p.note === "no media",
  );
  return { proposals, outcomes: unwrap(await apply("move", todo)) };
};

const conflictSetup = async () => {
  const { lib } = await setup();
  const old = join(lib.movies, "Harbor.Lights.2017.2160p-GRP");
  await mkdir(old);
  await Bun.write(join(old, "Harbor.Lights.2017.2160p-GRP.mkv"), "4k version, 4k version, 4k version");
  await mkdir(join(lib.movies, "Harbor Lights (2017) [imdbid-tt0000001]"));
  await Bun.write(join(lib.movies, DST), "1080p version, other bytes entirely");
  return { lib, old };
};

// Bun.file().exists() is false for directories; stat covers both.
const exists = (p: string) =>
  Bun.file(p)
    .stat()
    .then(
      () => true,
      () => false,
    );
const DST = "Harbor Lights (2017) [imdbid-tt0000001]/Harbor Lights (2017).mkv";

test("truncated copy from a killed run is repaired, source folder swept", async () => {
  const { lib } = await setup();
  const old = join(lib.movies, "Harbor.Lights.2017.1080p-GRP");
  await mkdir(old);
  const bytes = "x".repeat(200_000);
  await Bun.write(join(old, "Harbor.Lights.2017.1080p-GRP.mkv"), bytes);
  await Bun.write(join(old, "release.nfo"), "nfo");
  await mkdir(join(lib.movies, "Harbor Lights (2017) [imdbid-tt0000001]"));
  await Bun.write(join(lib.movies, DST), bytes.slice(0, 150_000));

  const { outcomes } = await run(lib);
  expect(outcomes.flatMap((o) => o.applied.map((a) => a.strategy))).toEqual(["repaired"]);
  expect((await Bun.file(join(lib.movies, DST)).text()).length).toBe(200_000);
  expect(await exists(old)).toBe(false);
});

test("a different file at the destination is a conflict: nothing moves, source folder survives", async () => {
  const { lib, old } = await conflictSetup();

  const { proposals, outcomes } = await run(lib);
  expect(proposals.map((p) => [p.note, p.moves.length, p.conflicts.length])).toEqual([
    ["already organized", 0, 0],
    [CONFLICT, 0, 1],
  ]);
  expect(outcomes).toEqual([]);
  expect(await exists(old)).toBe(true);
  expect(await Bun.file(join(lib.movies, DST)).text()).toBe("1080p version, other bytes entirely");
});

test("conflict resolved for the library copy: this file is dropped and its folder swept", async () => {
  const { lib, old } = await conflictSetup();

  const { outcomes } = await run(lib, (p) => ({
    ...p,
    resolutions: p.conflicts.map((move) => ({ move, keep: "library" })),
  }));
  expect(outcomes.flatMap((o) => o.applied.map((a) => a.strategy))).toEqual(["dropped"]);
  expect(outcomes[0]?.swept).toBe(true);
  expect(await exists(old)).toBe(false);
  expect(await Bun.file(join(lib.movies, DST)).text()).toBe("1080p version, other bytes entirely");
});

test("conflict resolved for this file: the library copy is replaced", async () => {
  const { lib, old } = await conflictSetup();

  const { outcomes } = await run(lib, (p) => ({
    ...p,
    resolutions: p.conflicts.map((move) => ({ move, keep: "this" })),
  }));
  expect(outcomes.flatMap((o) => o.applied.map((a) => a.strategy))).toEqual(["replaced"]);
  expect(await exists(old)).toBe(false);
  expect(await Bun.file(join(lib.movies, DST)).text()).toBe("4k version, 4k version, 4k version");
});

test("conflict resolved for this file: the library copy comes back when this one cannot take its place", async () => {
  const { lib, old } = await conflictSetup();
  await run(lib, (p) => {
    if (p.conflicts.length === 0) return p;
    rmSync(join(old, "Harbor.Lights.2017.2160p-GRP.mkv"));
    return { ...p, resolutions: p.conflicts.map((move) => ({ move, keep: "this" })) };
  });
  expect(await Bun.file(join(lib.movies, DST)).text()).toBe("1080p version, other bytes entirely");
  expect(await readdir(dirname(join(lib.movies, DST)))).toEqual(["Harbor Lights (2017).mkv"]);
});

test("conflict resolved for the library copy: this file stays when that one is gone by now", async () => {
  const { lib, old } = await conflictSetup();
  const { outcomes } = await run(lib, (p) => {
    if (p.conflicts.length === 0) return p;
    rmSync(join(lib.movies, DST));
    return { ...p, resolutions: p.conflicts.map((move) => ({ move, keep: "library" })) };
  });
  expect(outcomes.map((o) => o.failure)).toEqual([expect.stringContaining("ENOENT")]);
  expect(await readdir(old)).toEqual(["Harbor.Lights.2017.2160p-GRP.mkv"]);
});

test("a folder that cannot be read is not swept as empty", async () => {
  const { lib } = await setup();
  const old = join(lib.movies, "Harbor.Lights.2017.1080p-GRP");
  await Bun.write(join(old, "CD2", "film.mkv"), "film");
  const { outcomes } = await run(lib, (p) => {
    spyOn(fs, "readdir").mockImplementation((): Promise<never> =>
      Promise.reject(Object.assign(new Error("EMFILE: too many open files"), { code: "EMFILE" })),
    );
    return { ...p, moves: [], verified: false, note: "no media" };
  });
  mock.restore();
  expect(outcomes.map((o) => [o.swept, o.failure])).toEqual([[false, expect.stringContaining("EMFILE")]]);
  expect(await Bun.file(join(old, "CD2", "film.mkv")).text()).toBe("film");
});

test("a pinned identity is planned without matching against the folder name", async () => {
  const { lib } = await setup();
  await mkdir(join(lib.movies, "H4RB0R"));
  await Bun.write(join(lib.movies, "H4RB0R", "h4rb0r.mkv"), "film");
  const none: MetadataService = { ...meta, search: () => okAsync([]) };
  const entries = unwrap(await scan(lib.movies, "movie"));

  expect(await proposeAll(lib.templates, none, entries)).toBeOk([
    expect.objectContaining({ note: "no confident match" }),
  ]);

  expect(
    await proposeAll(
      lib.templates,
      none,
      entries.map((e) => ({ ...e, pinned: movie })),
    ),
  ).toBeOk([
    expect.objectContaining({ verified: true, moves: [expect.objectContaining({ dst: join(lib.movies, DST) })] }),
  ]);
});

test("junk-only leftover folders are removed; second run is a no-op", async () => {
  const { lib } = await setup();
  await mkdir(join(lib.movies, "Old.Release.2017-GRP"));
  await Bun.write(join(lib.movies, "Old.Release.2017-GRP", "www.site.jpg"), "jpg");
  await mkdir(join(lib.movies, "Empty Folder (1999)"));
  await Bun.write(join(lib.movies, "stray.txt"), "not ours");
  await mkdir(join(lib.movies, "Harbor.Lights.2017-GRP"));
  await Bun.write(join(lib.movies, "Harbor.Lights.2017-GRP", "Harbor.Lights.2017-GRP.mkv"), "film");

  const first = await run(lib);
  expect(first.outcomes.filter((o) => o.swept).length).toBe(3);
  expect((await readdir(lib.movies)).toSorted()).toEqual(["Harbor Lights (2017) [imdbid-tt0000001]", "stray.txt"]);

  const second = await run(lib);
  expect(second.outcomes).toEqual([]);
  expect(second.proposals.map((p) => p.note)).toEqual(["already organized"]);
});
