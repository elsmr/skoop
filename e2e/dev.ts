// A disposable full stack for poking at the app by hand or from an agent,
// all from source: fake providers, a daemon on a fresh SKOOP_HOME with two
// users and a seeded library, and the HMR web server in front of it. Daemon
// and UI reload on edit. Ctrl-C tears it all down.
// Worktrees run side by side: each gets its own ports and tags its telemetry.
//   --lan   listen on every interface, so a TV on the network can sign in
//   --otel  start ClickStack (compose.dev.yml) and export traces, metrics and logs to it
import { Database } from "bun:sqlite";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { git, ROOT, SLOT } from "../scripts/slot";

const flags = new Set(process.argv.slice(2));
const WORKTREE = basename(ROOT);
const MAIN = join(ROOT, "packages/cli/src/main.ts");
const COMPOSE = ["docker", "compose", "-f", join(ROOT, "compose.dev.yml"), "--profile", "otel"];

const OTLP = "http://localhost:4318";
if (flags.has("--otel")) {
  if (Bun.spawnSync([...COMPOSE, "up", "-d", "clickstack"], { stdout: "inherit", stderr: "inherit" }).exitCode !== 0)
    process.exit(1);
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT ??= OTLP;
}
// Every worktree exports to the one ClickStack; this is what tells their data apart.
process.env.OTEL_RESOURCE_ATTRIBUTES = [process.env.OTEL_RESOURCE_ATTRIBUTES, `skoop.worktree=${WORKTREE}`]
  .filter(Boolean)
  .join(",");
// The harness reads SKOOP_BIN and the OTEL_* variables at import time, hence the dynamic import.
process.env.SKOOP_BIN ??= `bun ${MAIN}`;
const { daemon, EXTRAS, fakes, home, MOVIE, removeTempDirs, seeder, SHOW, skoop, UNTAGGED, until, writeUntagged } =
  await import("./harness");
process.on("exit", removeTempDirs);
const { lanAddresses } = await import("@skoop/core");

export const USER = { name: "dev", password: "dev-password" };
export const GUEST = { name: "guest", password: "guest-password" };
const WEB_PORT = Number(process.env.PORT ?? 5173 + 10 * SLOT);
// Not 5700, which a real install uses.
const DAEMON_PORT = Number(process.env.DAEMON_PORT ?? 5701 + 10 * SLOT);
const web = `http://localhost:${WEB_PORT}`;
const lan = flags.has("--lan");

// Without this a leftover daemon on the port answers /health and gets claimed in this one's place.
const inUse = (
  await Promise.all(
    [WEB_PORT, DAEMON_PORT].map((p) =>
      fetch(`http://127.0.0.1:${p}`).then(
        () => [p],
        () => [],
      ),
    ),
  )
).flat();
if (inUse.length) {
  console.error(
    inUse.map((p) => `port ${p} is in use: lsof -nP -iTCP:${p} -sTCP:LISTEN, or set PORT / DAEMON_PORT`).join("\n"),
  );
  process.exit(1);
}

const release = (name: string, year: string, ep = "") =>
  `${name.replace(/[^\w\s]/g, "").replace(/\s+/g, ".")}.${ep || year}.1080p.WEB-DL.x264-GRP`;
const ep = (n: number) => `S01E${String(n).padStart(2, "0")}`;

// The collector drops what arrives before it is up, and ClickStack takes ~20 s from cold.
if (
  flags.has("--otel") &&
  !(await until(
    () =>
      fetch(OTLP).then(
        () => true,
        () => undefined,
      ),
    90_000,
    1000,
  ))
) {
  console.error(`ClickStack did not answer on ${OTLP}`);
  process.exit(1);
}

const fake = fakes();
const seed = await seeder();
// Three minutes of video (~9 MB) at 60 kB/s: one of Tidewater's episodes
// takes a few minutes to arrive, so there is something to play while it does.
const trickle = await seeder({ seconds: 180, uploadBps: 60_000 });
const scim = { token: crypto.randomUUID() + crypto.randomUUID(), token_expires: "2999-12-31" };
const h = await home(fake.url, {
  listen: `${lan ? "0.0.0.0" : "127.0.0.1"}:${DAEMON_PORT}`,
  // The web app first: it is what setup hints point at. 10.0.2.2 is the Android emulator's
  // name for this machine; localhost is a device's own, forwarded here by `adb reverse`.
  origins: [web, `http://localhost:${DAEMON_PORT}`, `http://10.0.2.2:${DAEMON_PORT}`],
  idp: fake.idp,
  groups: true,
  scim,
});
const d = await daemon(h, ["bun", "--watch", "--no-clear-screen", MAIN]);
if (!d.up) {
  console.error(d.logs());
  process.exit(1);
}
await d.claim(USER.name, USER.password);
await d.asUser(USER.name, USER.password, "users:write watch");
const guest = await d.api<{ id?: number }>("/api/users", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify({ ...GUEST, role: "viewer" }),
});
if (guest.id === undefined) console.error(`add ${GUEST.name}: ${JSON.stringify(guest)}`);

// Left out of the library so Add has something to find. (The apostrophe
// title would not match its release anyway: vocabulary/match.ts norm() keeps
// "cartographer s" as two words while release names drop the apostrophe.)
const catalogueOnly = new Set(["The Cartographer's Daughter", "Bramble Street"]);
const movies = EXTRAS.filter(
  (m) => m.type === "movie" && !catalogueOnly.has(m.name) && !UNTAGGED.some((u) => u.imdb_id === m.imdb_id),
);
const meridian = { imdb_id: "tt0000012", name: "The Long Meridian", year: "2023" };
// A season pack: three episodes done, the fourth from a throttled peer, two at 0% forever.
const tidewater = { imdb_id: "tt0000013", name: "Tidewater Hollow", year: "2019" };
const tidewaterEps = [1, 2, 3, 4, 5, 6].map((n) => release(tidewater.name, tidewater.year, ep(n)));
const tidewaterPack = release(tidewater.name, tidewater.year, "S01");
const tidewaterVideo = (i: number) => (i === 3 ? trickle.sample : seed.sample);
await trickle.seedPack(tidewaterPack, tidewaterEps, (i) => i === 3, tidewaterVideo);
const tidewaterRelease = await seed.seedPack(tidewaterPack, tidewaterEps, (i) => i < 3, tidewaterVideo);
// Not downloaded, for Play now in Add: a pack whose E01 comes from the throttled peer.
const bramble = { name: "Bramble Street", year: "2018" };
const brambleEps = [1, 2, 3, 4, 5, 6].map((n) => release(bramble.name, bramble.year, ep(n)));
const bramblePack = release(bramble.name, bramble.year, "S01");
const brambleVideo = (i: number) => (i === 0 ? trickle.sample : seed.sample);
await trickle.seedPack(bramblePack, brambleEps, (i) => i === 0, brambleVideo);
const brambleRelease = await seed.seedPack(bramblePack, brambleEps, (i) => i > 0, brambleVideo);
// Everything but one is seeded and plays; Orbital Decay never gets a peer, so
// the activity tray always has something at 0%. Its seeded 720p ranks below
// the stalled 1080p, so it is what a swap goes to.
const film = await seed.film();
const playable = [MOVIE, ...movies.filter((m) => m.name !== "Orbital Decay")];
fake.releases.push(
  ...(await Promise.all(playable.map((m) => seed.seed(release(m.name, m.year))))),
  ...(await Promise.all([1, 2, 3].map((n) => seed.seed(release(SHOW.name, SHOW.year, ep(n)), film)))),
  ...(await Promise.all([1, 2, 3].map((n) => seed.seed(release(meridian.name, meridian.year, ep(n)))))),
  { ...tidewaterRelease, magnet: `${tidewaterRelease.magnet}&x.pe=127.0.0.1:${trickle.port}` },
  { ...brambleRelease, magnet: `${brambleRelease.magnet}&x.pe=127.0.0.1:${trickle.port}` },
  fake.stalled(release("Orbital Decay", "2020")),
  await seed.seed(release("Orbital Decay", "2020").replace("1080p", "720p")),
);

for (const m of [MOVIE, ...movies]) {
  const r = await skoop(h, "download", m.imdb_id, "--yes");
  if (r.code !== 0) console.error(`get ${m.name}: ${r.stderr.trim()}`);
}
for (const s of [SHOW, meridian, tidewater]) {
  const r = await skoop(h, "download", s.imdb_id, "--season", "1", "--yes");
  if (r.code !== 0) console.error(`get ${s.name}: ${r.stderr.trim()}`);
}
// Quiet Signal is long enough to have an intro and credits; nothing in a test pattern would be found as one.
const signals = () => [...new Bun.Glob("Quiet Signal*/**/*.mkv").scanSync({ cwd: h.series, absolute: true })];
await until(async () => (signals().length === 3 ? true : undefined), 30_000);
for (const video of signals()) {
  const { size, mtimeMs } = statSync(video);
  const skips = [
    { kind: "intro", start: 30, end: 75, source: "fingerprint", confirmed: true },
    { kind: "credits", start: 660, source: "fingerprint", confirmed: true },
  ];
  mkdirSync(join(dirname(video), ".skoop"), { recursive: true });
  writeFileSync(
    join(dirname(video), ".skoop", `${basename(video, ".mkv")}.skips.json`),
    JSON.stringify({ skips, size, mtimeMs }),
  );
}
await skoop(h, "follow", SHOW.imdb_id, "--season", "1");
await writeUntagged(h, seed.sample);

// Some history, so Home has something to continue: Harbor Lights 42% in, Quiet Signal two episodes in.
for (const [path, body] of [
  [`${MOVIE.imdb_id}/movie`, { position: 2400, duration: 5700 }],
  [`${SHOW.imdb_id}/${ep(1)}`, { watched: true }],
  [`${SHOW.imdb_id}/${ep(2)}`, { watched: true }],
] as const) {
  const r = await d.api<object>(`/api/watch/${path}`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (Object.keys(r).length) console.error(`watch ${path}: ${JSON.stringify(r)}`);
}

// A TV signs in with a code someone types on /activate; here every waiting code is approved
// as the owner. The event the daemon publishes carries only part of the code, hence the database.
const pending = new Database(join(h.dir, "skoop.db"), { readonly: true }).query<{ user_code: string }, []>(
  "SELECT user_code FROM oauth_device_codes WHERE state = 'pending' AND expires_at > unixepoch()",
);
const approve = async () => {
  const codes = pending.all();
  const cookie = codes.length ? await d.login(USER.name, USER.password) : "";
  for (const { user_code } of codes) {
    const res = await fetch(`${d.url}/oauth/device`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ code: user_code, approve: true }),
    });
    console.log(`  tv:         ${res.status === 204 ? "signed in" : `not signed in (${res.status})`} as ${USER.name}`);
  }
};
void (async () => {
  for (;;) {
    await approve().catch((e: unknown) => console.error(`tv sign-in: ${String(e)}`));
    await Bun.sleep(1000);
  }
})();

// A TV attached over adb reaches this daemon at its own localhost:DAEMON_PORT.
const ADB = join(process.env.ANDROID_HOME ?? "/opt/homebrew/share/android-commandlinetools", "platform-tools/adb");
const devices = existsSync(ADB)
  ? Bun.spawnSync([ADB, "devices"])
      .stdout.toString()
      .split("\n")
      .slice(1)
      .flatMap((l) => (l.endsWith("\tdevice") ? [l.split("\t")[0] ?? ""] : []))
  : [];
// There is one TV: the stack holding this lock forwards to it, and only its agent drives it.
// A holder whose process is gone holds nothing.
const TV_LOCK = join(resolve(ROOT, git("rev-parse", "--git-common-dir") || ".dev"), "skoop-tv.lock");
const holder = () => (existsSync(TV_LOCK) ? readFileSync(TV_LOCK, "utf8").trim() : "");
const heldBy = (() => {
  const [pid = "", who = ""] = holder().split(" ");
  if (!devices.length || (pid && Bun.spawnSync(["kill", "-0", pid]).exitCode === 0)) return pid ? who : undefined;
  writeFileSync(TV_LOCK, `${process.pid} ${WORKTREE}\n`);
  process.on("exit", () => holder().startsWith(`${process.pid} `) && rmSync(TV_LOCK, { force: true }));
  return WORKTREE;
})();
const reversed = (heldBy === WORKTREE ? devices : []).filter(
  (s) => Bun.spawnSync([ADB, "-s", s, "reverse", `tcp:${DAEMON_PORT}`, `tcp:${DAEMON_PORT}`]).exitCode === 0,
);

const hmr = Bun.spawn(["bun", "--hot", "dev.ts"], {
  cwd: join(ROOT, "packages/web"),
  env: { ...process.env, SKOOP_DAEMON: d.url, PORT: String(WEB_PORT) },
  stdout: "inherit",
  stderr: "inherit",
});

const tvAt = [
  ...(heldBy && heldBy !== WORKTREE ? [`adb devices held by ${heldBy} (${TV_LOCK})`] : []),
  ...(reversed.length ? [`localhost:${DAEMON_PORT} (adb: ${reversed.join(", ")})`] : []),
  `10.0.2.2:${DAEMON_PORT} (emulator)`,
  ...(lan ? lanAddresses().map((a) => `${a}:${DAEMON_PORT}`) : []),
];
const otel = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
console.log(`
  web (HMR):  ${web}
  daemon:     ${d.url}${lan ? "  (on every interface: dev / dev-password work from the whole network)" : ""}
  sign in:    ${USER.name} / ${USER.password} (owner) · ${GUEST.name} / ${GUEST.password} (viewer)
  provider:   "Sign in with Halden ID", a fake that asks who to be and in which groups: admins own, crew manages,
              family watches, no group is refused; mara has no groups claim at all, which is a mistake in the setup
              sign out there, one browser or everywhere: ${fake.idp.issuer}/sessions
  scim:       ${d.url}/scim/v2, as the provider would with "Authorization: Bearer ${scim.token}"
  tv:         ${tvAt.join(" · ")}; its code is approved as ${USER.name}
  home:       ${h.dir}
  logs:       tail -f ${join(h.dir, "daemon.log")}
  cli:        SKOOP_HOME=${h.dir} SKOOP_E2E_UPSTREAM=${fake.url} bun ${MAIN} <cmd>${
    otel
      ? `
  otel:       ${otel}, tagged skoop.worktree=${WORKTREE}${otel === OTLP ? ` · HyperDX http://localhost:8080 · SQL docker exec skoop-dev-clickstack-1 clickhouse-client -q "…"` : ""}`
      : ""
  }
`);

const stop = async () => {
  hmr.kill();
  reversed.forEach((s) => Bun.spawnSync([ADB, "-s", s, "reverse", "--remove", `tcp:${DAEMON_PORT}`]));
  await d.stop();
  await Promise.all([seed.stop(), trickle.stop()]);
  await fake.stop();
  process.exit(0);
};
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
