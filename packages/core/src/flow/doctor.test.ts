import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { afterEach, expect, setSystemTime, spyOn, test } from "bun:test";
import { buildAdapters } from "../adapters";
import { parseConfig } from "../config";
import { openDb } from "../db";
import { unwrap } from "../test";
import { checkService, collectChecks } from "./doctor";
import { openSettings } from "./settings";

const run = async (enrich: Record<string, unknown>, auth?: Record<string, unknown>, name = "subtitles") => {
  const dir = await mkdtemp(`${tmpdir()}/skoop-doctor-`);
  const config = unwrap(parseConfig({ library: { movies: dir, series: dir }, enrich, auth }));
  const checks = unwrap(
    await collectChecks({ config, db: unwrap(openDb(":memory:")), daemonUp: false, remote: false }),
  );
  return checks.find((c) => c.name === name);
};

test("subtitles: a warning when languages are wanted but no provider can fetch them", async () => {
  expect(await run({})).toMatchObject({ ok: "warn", group: "media" });
  expect(await run({ subtitles: { languages: [] } })).toBeUndefined();
  expect(await run({ subtitles: { subdl: { api_key: "k" } } })).toBeUndefined();
});

test("one service is tried by name, also when the order leaves it out; a refused key has a code", async () => {
  const fetched = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(async () => new Response("no", { status: 401 }), { preconnect: () => {} }),
  );
  const config = unwrap(
    parseConfig({ metadata: { order: ["cinemeta"], tmdb: { api_key: "k" }, omdb: { api_key: "k" } } }),
  );
  expect(await checkService(config, "tmdb")).toBeOk([
    expect.objectContaining({ name: "tmdb", ok: false, code: "key_refused" }),
  ]);
  expect(fetched).toHaveBeenCalledTimes(1);
  expect(await checkService(config, "plex")).toBeOk([]);
  fetched.mockRestore();
});

test("an MDBList key saved in the app checks out and fills in scores", async () => {
  const media = {
    id: 1,
    imdb_id: "tt0111161",
    title: "Vellmar",
    year: 1979,
    type: "movie",
    ratings: [
      { source: "imdb", value: 8.1, score: 81 },
      { source: "tomatoes", value: 90, score: 90 },
    ],
  };
  const fetched = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async (input: string | URL | Request) =>
        (input instanceof Request ? input.url : String(input)).startsWith(
          "https://api.mdblist.com/imdb/movie/tt0111161/?apikey=k%2B1",
        )
          ? Response.json(media)
          : new Response("no", { status: 404 }),
      { preconnect: () => {} },
    ),
  );
  const { config, save } = unwrap(openSettings({ path: "", file: {}, env: {} }, unwrap(openDb(":memory:"))));
  unwrap(await save({ "metadata.mdblist.api_key": "k+1" }));
  expect(await checkService(config, "mdblist")).toBeOk([{ name: "mdblist", ok: true, detail: "key ok" }]);
  const provider = buildAdapters(config).metadata.find((p) => p.name === "mdblist");
  expect(await provider?.get("tt0111161", "movie")).toBeOk(
    expect.objectContaining({ ratings: { imdb: 8.1, rottenTomatoes: 90 } }),
  );
  fetched.mockRestore();
});

test("no check sends anyone to the config file, since the web app shows them too", async () => {
  const config = unwrap(
    parseConfig({
      hwaccel: { mode: "off" },
      auth: {
        oidc: { issuer: "https://id.example", client_id: "x", client_secret: "y" },
        scim: { token: "t".repeat(32), token_expires: "2020-01-01" },
      },
    }),
  );
  const checks = unwrap(await collectChecks({ config, db: unwrap(openDb(":memory:")), daemonUp: true, remote: false }));
  expect(checks.filter((c) => c.ok !== true).map((c) => c.name)).toEqual(
    expect.arrayContaining(["indexers", "subtitles", "scim token"]),
  );
  expect(checks.filter((c) => /config|toml|\b[a-z]+\.[a-z]+_[a-z]+|\[\w/.test(c.detail ?? ""))).toEqual([]);
});

afterEach(() => {
  setSystemTime();
});
test("scim token: a warning from 30 days before its last day, a failure after it", async () => {
  const oidc = { issuer: "https://id.example", client_id: "x", client_secret: "y", name: "Halden ID" };
  const scim = { token: "t".repeat(32), token_expires: "2027-05-31" };
  const on = async (day: string) => {
    setSystemTime(new Date(day));
    return (await run({}, { oidc, scim }, "scim token"))?.ok;
  };
  expect(await on("2027-04-30T23:59:59Z")).toBe(true);
  expect([await on("2027-05-01T00:00:00Z"), await on("2027-05-31T23:59:59Z")]).toEqual(["warn", "warn"]);
  expect(await on("2027-06-01T00:00:00Z")).toBe(false);
  expect(await run({}, { oidc, scim }, "scim token")).toMatchObject({ detail: expect.stringContaining("Halden ID") });
  expect(await run({}, { oidc }, "scim token")).toBeUndefined();
});
