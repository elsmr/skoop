import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Browser, chromium, type Locator, type Page } from "playwright";
import { daemon, fakes, home, MOVIE, removeTempDirs, seeder, SHOW, skoop, until, writeUntagged } from "./harness";

const fake = fakes();
const seed = await seeder();
const h = await home(fake.url);
const d = await daemon(h);
const browser: Browser = await chromium.launch();
const page: Page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
// The library expect() has no Playwright matchers; locators auto-wait, so
// visible-or-timeout is the assertion.
const visible = (l: Locator) => l.waitFor({ state: "visible", timeout: 10_000 });
// The page's own policy (api.ts pageHeaders) must never trip on what the app does.
const cspViolations: string[] = [];
page.on("console", (m) => {
  if (/Content[- ]Security[- ]Policy/i.test(m.text())) cspViolations.push(m.text());
});
const skoopCookies = async () => (await page.context().cookies()).filter((c) => c.name.startsWith("skoop_"));

beforeAll(() => {
  expect(d.up).toBe(true);
  expect(d.setupCode).toHaveLength(8);
});
afterAll(async () => {
  await browser.close();
  await d.stop();
  await seed.stop();
  await fake.stop();
  removeTempDirs();
});

// A page as packages/desktop shows it: the shell's init script and IPC, with
// server_info naming `window.shellCode` as the built-in server's current code.
// Every text the page shows is recorded in `window.seen`.
const asDesktop = async (url: string) => {
  const shell = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await shell.addInitScript(() => {
    const seen: string[] = [];
    const invoke = async (cmd: string) =>
      cmd === "server_info"
        ? { mode: "this-computer", url: location.origin, setup_code: Reflect.get(window, "shellCode") }
        : null;
    Object.assign(window, { seen, skoopDesktop: { ipc: 1, version: "e2e" }, __TAURI__: { core: { invoke } } });
    new MutationObserver(() => {
      const text = document.body?.innerText ?? "";
      if (text !== seen.at(-1)) seen.push(text);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
  const p = await shell.newPage();
  await p.goto(url);
  const seen = async () => {
    const texts: unknown = await p.evaluate(() => Reflect.get(window, "seen"));
    return Array.isArray(texts) ? texts.map(String) : [];
  };
  return { shell, p, seen };
};
const claimWording = /claim|setup code|owner/i;

test("desktop: the app's own fresh server opens on Create your account, with no claim wording from the first paint", async () => {
  const { shell, p, seen } = await asDesktop(`${d.url}/claim?token=${d.setupCode}`);
  await visible(p.getByRole("button", { name: "Create account" }));
  const texts = await seen();
  await shell.close();
  expect(texts.find((t) => t.trim() !== "")).toContain("Create your account");
  expect(texts.filter((t) => claimWording.test(t))).toEqual([]);
});

test("desktop: a refused code is retried with the shell's current one, and never brings up the code step", async () => {
  const own = await daemon(await home(fake.url));
  const { shell, p, seen } = await asDesktop(`${own.url}/claim?token=00000000`);
  await p.getByLabel("Name").fill("me");
  await p.getByLabel("Password").fill("correct horse");
  await p.evaluate(() => Object.assign(window, { shellCode: "11111111" }));
  await p.getByRole("button", { name: "Create account" }).click();
  await visible(p.getByRole("alert").filter({ hasText: "The account could not be created. Try again." }));
  const texts = await seen();
  await p.evaluate((code) => Object.assign(window, { shellCode: code }), own.setupCode);
  await p.getByRole("button", { name: "Create account" }).click();
  await p.waitForURL(/\/welcome$/);
  await shell.close();
  await own.stop();
  expect(texts.filter((t) => claimWording.test(t))).toEqual([]);
});

test("claim: the daemon's code creates the owner in the browser and signs it in", async () => {
  await page.goto(`${d.url}/claim?token=${d.setupCode}`);
  await page.getByLabel("Name").fill("owner");
  await page.getByLabel("Password").fill("correct horse");
  await page.getByRole("button", { name: "Create owner account" }).click();
  await page.waitForURL(`${d.url}/`);
  await visible(page.getByRole("button", { name: "Search" }));
  const cookies = await skoopCookies();
  expect(cookies.map((c) => c.name).toSorted()).toEqual(["skoop_as", "skoop_at", "skoop_rt"]);
  expect(cookies.every((c) => c.httpOnly && c.sameSite === "Lax")).toBe(true);
  expect(cookies.find((c) => c.name === "skoop_rt")?.path).toBe("/oauth/token");
  await d.asUser("owner", "correct horse");
});

test("sign out clears the cookies; the login page signs back in", async () => {
  await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.waitForURL(/\/login$/);
  expect(await skoopCookies()).toEqual([]);
  await page.getByLabel("Name").fill("owner");
  await page.getByLabel("Password").fill("correct horse");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(`${d.url}/`);
  await visible(page.getByRole("button", { name: "Search" }));
});

test("library wall shows the imported title", async () => {
  fake.releases.push(await seed.seed("Harbor.Lights.2017.1080p.WEB-DL.x264-GRP"));
  expect((await skoop(h, "download", MOVIE.imdb_id, "--yes")).code).toBe(0);
  // Downloaded and indexed for playback: until then the card says so instead
  // of "in library", and the player shows progress rather than a <video>.
  const indexed = await until(async () => {
    const files = await d.api<{ indexed: boolean }[]>(`/api/items/${MOVIE.imdb_id}/files`);
    return files.length > 0 && files.every((f) => f.indexed) ? true : undefined;
  }, 60_000);
  expect(indexed).toBe(true);
  await page.goto(d.url);
  await visible(page.getByRole("link", { name: /^Harbor Lights, 2017, Movie, In library/ }));
});

test("⌘K hands off to Add; a picked result offers its releases by profile and Download adds a download", async () => {
  fake.releases.push(fake.stalled("Northern.Lights.2010.1080p.WEB-DL.x264-GRP"));
  await page.goto(d.url);
  await visible(page.getByRole("button", { name: "Search" }));
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder(/Search your library/).fill("northern");
  await page.getByRole("option", { name: /^Add “northern”/ }).click();
  await page.waitForURL(/\/add\?q=northern$/);

  const result = page.getByRole("link", { name: /Northern Lights \(2010\)/ });
  await result.click();
  // Add animates out over the title page; until it has, its hits' Download buttons are on the page too.
  await result.waitFor({ state: "detached" });
  // The picker follows the profile: the x264 release fits config's default (hd), not compact (x265 only).
  await page.getByRole("button", { name: "Choose release", exact: true }).click();
  const picker = page.getByRole("dialog");
  await visible(picker.getByText("1 of 1 acceptable"));
  await picker.getByRole("combobox", { name: "Quality profile" }).selectOption({ label: "Compact 1080p, x265" });
  await visible(picker.getByText("1 outside this profile"));
  await page.keyboard.press("Escape");

  const added = page.waitForResponse((r) => r.url().endsWith("/api/downloads") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Download", exact: true }).click();
  expect((await added).ok()).toBe(true);
  await visible(page.getByRole("button", { name: "Downloading", exact: true }));

  await page.goto(d.url);
  await visible(page.getByRole("link", { name: /^Northern Lights, 2010, Movie, Downloading/ }));
});

test("settings: the owner adds an indexer that searches at once, checks the system, adds a user", async () => {
  await page.goto(`${d.url}/settings/indexers`);
  // config.toml's indexer is listed and read-only; the fresh daemon knows no other.
  await visible(page.getByLabel("fake is set in config.toml"));
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByLabel("Name").fill("second");
  await page.getByLabel("Kind").selectOption("torznab");
  await page.getByLabel("URL", { exact: true }).fill("http://torznab.fake/torznab");
  await page.getByLabel("API key").fill("x");
  await page.getByRole("button", { name: "Test" }).click();
  await visible(page.getByText("caps ok"));
  await page.getByRole("button", { name: "Save" }).click();
  await visible(page.getByRole("switch", { name: "second enabled" }));
  // No restart: the next search already asks both.
  const cands = await d.api<{ outcomes: { indexer: string }[] }>(`/api/items/${MOVIE.imdb_id}/candidates`);
  expect(cands.outcomes.map((o) => o.indexer).toSorted()).toEqual(["fake", "second"]);
  await page.getByRole("switch", { name: "second enabled" }).click();
  await until(async () => {
    const c = await d.api<{ outcomes: { indexer: string }[] }>(`/api/items/${MOVIE.imdb_id}/candidates`);
    return c.outcomes.length === 1 ? true : undefined;
  }, 10_000);

  await page.getByRole("link", { name: "System" }).click();
  await visible(page.getByRole("status").filter({ hasText: /Local checks pass|failed/ }));
  // Indexers are only asked for on demand.
  expect(await page.getByText("fake", { exact: true }).count()).toBe(0);
  await page.getByRole("button", { name: "Check services" }).click();
  await visible(page.getByText("fake", { exact: true }));

  await page.getByRole("link", { name: "Users" }).click();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByLabel("Name").fill("kid");
  await page.getByRole("textbox", { name: "Password" }).fill("long enough");
  await page.getByRole("button", { name: "Add", exact: true }).last().click();
  await visible(page.getByRole("combobox", { name: "Role of kid" }));
  expect(cspViolations).toEqual([]);
});

test("organize: the ready series is ticked, the movie joins once its title is picked, and both reach the library", async () => {
  await writeUntagged(h, new Uint8Array(4096).fill(0xa5));
  await page.goto(`${d.url}/settings/library`);
  await page.getByRole("link", { name: "Review…" }).click();
  const series = page.getByRole("checkbox", { name: "Saltmarsh (2015)" });
  const movie = page.getByRole("checkbox", { name: "Glass Orchard" });
  await visible(series);
  expect(await series.isChecked()).toBe(true);
  expect(await movie.isChecked()).toBe(false);
  await page.getByRole("radio", { name: "Glass Orchard (2016)" }).check();
  expect(await movie.isChecked()).toBe(true);

  await page.route(
    `${d.url}/api/library/organize`,
    (r) => r.fulfill({ status: 409, json: { error: { scope: "busy", message: "busy" } } }),
    { times: 1 },
  );
  await page.getByRole("button", { name: "Organize 2 folders" }).click();
  await visible(page.getByText("Skoop is already organizing the library.", { exact: false }));

  await page.getByRole("button", { name: "Organize 2 folders" }).click();
  await visible(page.getByText("2 organized · 0 failed · 0 skipped"));
  const library = await d.api<{ rows: { imdbId: string }[] }>("/api/library");
  expect(library.rows.map((r) => r.imdbId)).toEqual(expect.arrayContaining(["tt0000014", "tt0000016"]));
  expect(cspViolations).toEqual([]);
});

test("organize: a viewer opening its URL lands on Settings › General", async () => {
  const viewer = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await viewer.goto(`${d.url}/login`);
  await viewer.getByLabel("Name").fill("kid");
  await viewer.getByLabel("Password").fill("long enough");
  await viewer.getByRole("button", { name: "Sign in" }).click();
  await viewer.waitForURL(`${d.url}/`);
  await viewer.goto(`${d.url}/settings/library/organize`);
  await viewer.waitForURL(`${d.url}/settings`);
  await visible(viewer.getByRole("heading", { name: "General" }));
  await viewer.close();
});

test("player mounts and streams the file; nothing trips the page's CSP", async () => {
  const media = page.waitForResponse((r) => r.url().includes(`/media/${MOVIE.imdb_id}/movie/`) && r.ok());
  await page.goto(`${d.url}/title/${MOVIE.imdb_id}/play/movie`);
  await page.locator("video").waitFor({ state: "attached", timeout: 10_000 });
  expect((await media).ok()).toBe(true);
  await page.waitForFunction(() => (document.querySelector("video")?.readyState ?? 0) >= 2, undefined, {
    timeout: 15_000,
  });
  expect(cspViolations).toEqual([]);
});

test("mini player: closing the player stops it; the bar's Mini player shrinks it into a corner over the title", async () => {
  const titleUrl = `${d.url}/title/${MOVIE.imdb_id}`;
  await page.goto(`${titleUrl}/play/movie`);
  await page.locator("video").waitFor({ state: "attached", timeout: 10_000 });
  await page.getByRole("button", { name: "Close player" }).click();
  await page.waitForURL(titleUrl);
  await page.locator("video").waitFor({ state: "detached", timeout: 10_000 });

  await page.goto(`${titleUrl}/play/movie`);
  await page.locator("video").waitFor({ state: "attached", timeout: 10_000 });
  await page.getByRole("button", { name: "Mini player" }).click();
  await page.waitForURL(titleUrl);
  await visible(page.getByRole("region", { name: "Mini player" }));
  expect(await page.getByRole("region", { name: "Mini player" }).locator("video").count()).toBe(1);

  await page.getByRole("button", { name: "Close mini player" }).click();
  await page.locator("video").waitFor({ state: "detached", timeout: 10_000 });
});

test("picture-in-picture: leaving it still playing returns to the full player; leaving it paused, as its × does, stops", async () => {
  const titleUrl = `${d.url}/title/${MOVIE.imdb_id}`;
  const playUrl = `${titleUrl}/play/movie`;
  const video = page.locator("video");
  const intoPip = async () => {
    await page.goto(playUrl);
    await page.waitForFunction(() => (document.querySelector("video")?.readyState ?? 0) >= 1, undefined, {
      timeout: 10_000,
    });
    await video.evaluate(async (v: HTMLVideoElement) => {
      v.loop = true;
      v.muted = true;
      await v.play();
    });
    await page.mouse.move(640, 400);
    await page.getByRole("button", { name: "Picture in picture" }).click();
    await page.waitForURL(titleUrl);
  };

  await intoPip();
  await page.evaluate(() => document.exitPictureInPicture());
  await page.waitForURL(playUrl);
  expect(await video.evaluate((v: HTMLVideoElement) => v.paused)).toBe(false);

  await intoPip();
  await video.evaluate(async (v: HTMLVideoElement) => {
    v.pause();
    await document.exitPictureInPicture();
  });
  await video.waitFor({ state: "detached", timeout: 10_000 });
  expect(page.url()).toBe(titleUrl);
});

test("watch: the player reports its position; a saved position turns Play into Resume", async () => {
  const reported = page.waitForRequest(
    (r) => r.url().endsWith(`/api/watch/${MOVIE.imdb_id}/movie`) && r.method() === "PUT",
    { timeout: 15_000 },
  );
  await page.goto(`${d.url}/title/${MOVIE.imdb_id}/play/movie`);
  await page.locator("video").waitFor({ state: "attached", timeout: 10_000 });
  // Every play/pause reports; headless autoplay may be refused, so toggle by hand.
  await page.locator("video").click();
  expect((await reported).postDataJSON()).toMatchObject({ position: expect.any(Number) });

  // The clip is two seconds, under what the daemon counts as a watch; a
  // position the daemon keeps is put directly, as a longer film's would be.
  const put = await page.request.put(`${d.url}/api/watch/${MOVIE.imdb_id}/movie`, {
    data: { position: 300, duration: 600 },
    headers: { "sec-fetch-site": "same-origin" },
  });
  expect(put.ok()).toBe(true);
  await page.goto(`${d.url}/title/${MOVIE.imdb_id}`);
  await visible(page.getByRole("button", { name: /^Resume/ }));

  await page.request.put(`${d.url}/api/watch/${MOVIE.imdb_id}/movie`, {
    data: { watched: false },
    headers: { "sec-fetch-site": "same-origin" },
  });
  await page.reload();
  await visible(page.getByRole("button", { name: /^Play$/ }));
});

test("skips: an intro the daemon found gets a Skip intro button that jumps past it", async () => {
  // The clip is two seconds and has no siblings, so the enricher has nothing
  // to find; the sidecar it would write is put there by hand.
  const dir = join(h.movies, `${MOVIE.name} (${MOVIE.year}) [imdbid-${MOVIE.imdb_id}]`);
  const video = join(dir, `${MOVIE.name} (${MOVIE.year}).mkv`);
  const s = await stat(video);
  await mkdir(join(dir, ".skoop"), { recursive: true });
  await writeFile(
    join(dir, ".skoop", `${MOVIE.name} (${MOVIE.year}).skips.json`),
    JSON.stringify({
      skips: [{ kind: "intro", start: 0, end: 60, source: "fingerprint", confirmed: true }],
      size: s.size,
      mtimeMs: s.mtimeMs,
    }),
  );
  const files = await d.api<{ skips: unknown[] }[]>(`/api/items/${MOVIE.imdb_id}/files`);
  expect(files[0]?.skips).toEqual([{ kind: "intro", start: 0, end: 60, source: "fingerprint", confirmed: true }]);

  await page.goto(`${d.url}/title/${MOVIE.imdb_id}/play/movie`);
  await page.locator("video").waitFor({ state: "attached", timeout: 10_000 });
  await page.getByRole("button", { name: "Skip intro" }).click();
  await page.waitForFunction(() => (document.querySelector("video")?.currentTime ?? 0) >= 1.5, undefined, {
    timeout: 10_000,
  });
});

test("delete season: the season menu asks first, then the episodes on disk go", async () => {
  const episode = (n: number) => `Quiet.Signal.S01E0${n}.1080p.WEB-DL.x264-GRP`;
  fake.releases.push(await seed.seed(episode(1)), await seed.seed(episode(2)), await seed.seed(episode(3)));
  expect((await skoop(h, "download", SHOW.imdb_id, "--season", "1", "--yes")).code).toBe(0);
  const files = () => d.api<{ downloading?: unknown }[]>(`/api/items/${SHOW.imdb_id}/files`);
  const onDisk = async () => (await files()).filter((f) => !f.downloading).length;
  expect(await until(async () => ((await onDisk()) === 3 ? true : undefined), 60_000)).toBe(true);

  await page.goto(`${d.url}/title/${SHOW.imdb_id}`);
  await page.getByRole("button", { name: "More for season 1" }).click();
  await page.getByRole("menuitem", { name: "Delete season" }).click();
  const confirm = page.getByRole("dialog", { name: "Delete season 1?" });
  await visible(confirm.getByText("Its 3 episodes on disk are deleted."));
  await confirm.getByRole("button", { name: "Delete" }).click();
  await visible(page.getByText("Deleted Season 1"));
  expect(await files()).toEqual([]);
  await visible(page.getByRole("region", { name: "Season 1, 0 of 4 in library" }));
});
