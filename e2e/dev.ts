// A disposable full stack for poking at the app by hand or from an agent,
// all from source: fake providers, a daemon on a fresh SKOOP_HOME with an
// owner and a seeded library, and the HMR web server in front of it. Daemon
// and UI reload on edit. Ctrl-C tears it all down.
import { join, resolve } from "node:path";

const MAIN = resolve(import.meta.dir, "../packages/cli/src/main.ts");
// The harness reads SKOOP_BIN at import time, hence the dynamic import.
process.env.SKOOP_BIN ??= `bun ${MAIN}`;
const { daemon, EXTRAS, fakes, home, MOVIE, ROOT, seeder, SHOW, skoop, tv } = await import("./harness");

export const USER = { name: "dev", password: "dev-password" };
const WEB_PORT = Number(process.env.PORT ?? 5173);
const web = `http://localhost:${WEB_PORT}`;

const release = (name: string, year: string, ep = "") =>
  `${name.replace(/[^\w\s]/g, "").replace(/\s+/g, ".")}.${ep || year}.1080p.WEB-DL.x264-GRP`;
const ep = (n: number) => `S01E${String(n).padStart(2, "0")}`;

const fake = fakes();
const seed = await seeder();
const h = await home(fake.url, [web]);
const d = await daemon(h, ["bun", "--watch", "--no-clear-screen", MAIN]);
if (!d.up) {
  console.error(d.logs());
  process.exit(1);
}
await d.claim(USER.name, USER.password);
// A TV to cast to: the remote view and the cast paths have somewhere to go.
await d.asUser(USER.name, USER.password);
const livingRoom = tv(d);

// Left out of the library so Add has something to find. (The apostrophe
// title would not match its release anyway: vocabulary/match.ts norm() keeps
// "cartographer s" as two words while release names drop the apostrophe.)
const catalogueOnly = new Set(["The Cartographer's Daughter", "Bramble Street"]);
const movies = EXTRAS.filter((m) => m.type === "movie" && !catalogueOnly.has(m.name));
const meridian = { imdb_id: "tt0000012", name: "The Long Meridian", year: "2023" };
// Everything but one is seeded and plays; Orbital Decay never gets a peer, so
// the activity tray always has something at 0%.
const playable = [MOVIE, ...movies.filter((m) => m.name !== "Orbital Decay")];
fake.releases.push(
  ...(await Promise.all(playable.map((m) => seed.seed(release(m.name, m.year))))),
  ...(await Promise.all([1, 2, 3].map((n) => seed.seed(release(SHOW.name, SHOW.year, ep(n)))))),
  ...(await Promise.all([1, 2, 3].map((n) => seed.seed(release(meridian.name, meridian.year, ep(n)))))),
  fake.stalled(release("Orbital Decay", "2020")),
);

for (const m of [MOVIE, ...movies]) {
  const r = await skoop(h, "get", "--imdb", m.imdb_id, "--yes");
  if (r.code !== 0) console.error(`get ${m.name}: ${r.stderr.trim()}`);
}
for (const s of [SHOW, meridian]) {
  const r = await skoop(h, "get", "--imdb", s.imdb_id, "--season", "1", "--yes");
  if (r.code !== 0) console.error(`get ${s.name}: ${r.stderr.trim()}`);
}
await skoop(h, "follow", "--imdb", SHOW.imdb_id, "--season", "1");

const hmr = Bun.spawn(["bun", "--hot", "dev.ts"], {
  cwd: join(ROOT, "packages/web"),
  env: { ...process.env, SKOOP_DAEMON: d.url, PORT: String(WEB_PORT) },
  stdout: "inherit",
  stderr: "inherit",
});

console.log(`
  web (HMR):  ${web}
  daemon:     ${d.url}
  home:       ${h.dir}
  sign in:    ${USER.name} / ${USER.password}
  cli:        SKOOP_HOME=${h.dir} SKOOP_E2E_UPSTREAM=${fake.url} bun ${MAIN} <cmd>
`);

const stop = async () => {
  hmr.kill();
  livingRoom.close();
  await d.stop();
  await seed.stop();
  fake.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
