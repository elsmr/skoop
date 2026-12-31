import { afterAll, beforeAll, expect, test } from "bun:test";
import { copyFile, mkdir, rm, stat, writeFile } from "node:fs/promises";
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
// server_info naming `window.shellCode` as the built-in server's current code
// and `fresh` as where a new library goes. The folder picker answers `picks`.
// Every text the page shows is recorded in `window.seen`.
const asDesktop = async (
  url: string,
  fresh?: { movies: string; series: string },
  picks: { path: string; kind: "movies" | "series"; copies: boolean }[] = [],
) => {
  const shell = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await shell.addInitScript(
    ([library, folders]) => {
      const seen: string[] = [];
      const invoke = async (cmd: string) =>
        cmd === "server_info"
          ? {
              mode: "this-computer",
              url: location.origin,
              fresh: library,
              setup_code: Reflect.get(window, "shellCode"),
            }
          : cmd === "pick_folders"
            ? folders
            : null;
      Object.assign(window, { seen, skoopDesktop: { ipc: 1, version: "e2e" }, __TAURI__: { core: { invoke } } });
      new MutationObserver(() => {
        const text = document.body?.innerText ?? "";
        if (text !== seen.at(-1)) seen.push(text);
      }).observe(document, { subtree: true, childList: true, characterData: true });
    },
    [fresh, picks] as const,
  );
  const p = await shell.newPage();
  await p.goto(url);
  const seen = async () => {
    const texts: unknown = await p.evaluate(() => Reflect.get(window, "seen"));
    return Array.isArray(texts) ? texts.map(String) : [];
  };
  return { shell, p, seen };
};
const claimWording = /claim|setup code|owner/i;

// A server as an install leaves it: no folders, no indexer, no keys, no profile.
const bare = async () => {
  const fresh = await home(fake.url);
  const config = Bun.file(join(fresh.dir, "config.toml"));
  await config.write(
    (await config.text()).replace(
      /\[(library|quality|indexers\.torznab\.fake|enrich\.subtitles\.subdl)\]\n([^[].*\n)+/g,
      "",
    ),
  );
  return fresh;
};
const claimIn = async (p: Page, own: { url: string; setupCode: string }) => {
  await p.goto(`${own.url}/claim?token=${own.setupCode}`);
  await p.getByLabel("Username").fill("me");
  await p.getByLabel("Password").fill("correct horse");
  await p.getByRole("button", { name: "Create owner account" }).click();
};
// Leaves a step of setup by the button named, once that step is the one showing.
const leave = async (p: Page, step: string, button: string) => {
  await visible(p.getByRole("heading", { name: step, level: 2 }));
  await p.getByRole("button", { name: button, exact: true }).click();
};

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
  await p.getByLabel("Username").fill("me");
  await p.getByLabel("Password").fill("correct horse");
  await p.evaluate(() => Object.assign(window, { shellCode: "11111111" }));
  await p.getByRole("button", { name: "Create account" }).click();
  await visible(p.getByRole("alert").filter({ hasText: "The account could not be created. Try again." }));
  const texts = await seen();
  await p.evaluate((code) => Object.assign(window, { shellCode: code }), own.setupCode);
  await p.getByRole("button", { name: "Create account" }).click();
  await p.waitForURL(/\/welcome\/folders$/);
  await shell.close();
  await own.stop();
  expect(texts.filter((t) => claimWording.test(t))).toEqual([]);
});

test("desktop: Home has no folder warning after the media step, and one for a missing folder goes once it is back", async () => {
  const fresh = await home(fake.url);
  const config = Bun.file(join(fresh.dir, "config.toml"));
  // No [library], as the app writes it: the folders start at the defaults, which do not exist here.
  await config.write((await config.text()).replace(/\[library\]\n.*\n.*\n/, ""));
  const own = await daemon(fresh);
  const folders = { movies: join(fresh.dir, "Skoop", "Movies"), series: join(fresh.dir, "Skoop", "Series") };
  const { shell, p } = await asDesktop(`${own.url}/claim?token=${own.setupCode}`, folders);
  await p.getByLabel("Username").fill("me");
  await p.getByLabel("Password").fill("correct horse");
  await p.getByRole("button", { name: "Create account" }).click();
  const warning = p.getByText("not writable or missing").first();
  // Home is already there, under the media step, and has asked about the defaults.
  await warning.waitFor({ state: "attached", timeout: 10_000 });
  await leave(p, "Your media", "Continue");
  await leave(p, "Downloads", "Continue");
  await leave(p, "Title info", "Continue");
  await leave(p, "Subtitles", "Continue");
  await leave(p, "Setup is done", "Find something to watch");
  await p.waitForURL(`${own.url}/`);
  await warning.waitFor({ state: "detached", timeout: 5_000 });

  await rm(folders.movies, { recursive: true });
  await p.reload();
  await visible(p.getByText(`${folders.movies} not writable or missing`));
  await mkdir(folders.movies);
  await p.evaluate(() => window.dispatchEvent(new Event("focus")));
  await warning.waitFor({ state: "detached", timeout: 5_000 });
  await shell.close();
  await own.stop();
}, 60_000);

test("setup: following the steps ends in a search that finds a title and a download that starts", async () => {
  const fresh = await bare();
  const own = await daemon(fresh);
  const p = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await claimIn(p, own);
  await p.getByRole("combobox", { name: "Movies folder" }).fill(fresh.movies);
  await p.getByRole("combobox", { name: "Series folder" }).fill(fresh.series);
  await leave(p, "Your media", "Continue");

  await p.getByLabel("Paste indexer addresses, one per line").fill("http://torznab.fake/torznab");
  await p.getByRole("button", { name: "Add", exact: true }).click();
  // As Jackett copies it, without its key: that is asked for in place.
  await p.getByLabel("API key for torznab.fake").fill("x");
  await p.keyboard.press("Enter");
  await visible(p.getByRole("switch", { name: /enabled$/ }));
  const quality = p.getByLabel("Quality", { exact: true });
  await until(async () => (await quality.inputValue()) === "compact" || undefined);
  expect(await quality.inputValue()).toBe("compact");
  // The release below is x264, which compact turns away.
  await quality.selectOption({ label: "1080p" });
  await visible(p.getByText("New downloads use 1080p"));
  await leave(p, "Downloads", "Continue");

  // Closed halfway: Home goes on where it stopped.
  await visible(p.getByRole("heading", { name: "Title info", level: 2 }));
  await p.goto(own.url);
  await p.waitForURL(/\/welcome\/info$/);
  await p.getByRole("checkbox", { name: "TMDB" }).check();
  const tmdb = p.getByRole("form", { name: "TMDB" });
  await tmdb.getByLabel("API key").fill("a-real-key");
  await tmdb.getByRole("button", { name: "Test and save" }).click();
  await visible(tmdb.getByText("TMDB accepts it."));
  await leave(p, "Title info", "Continue");

  // Back to a step that was done, by keyboard, and on again.
  await p.getByRole("link", { name: /^Downloads\s*done$/ }).press("Enter");
  await leave(p, "Downloads", "Continue");
  await leave(p, "Title info", "Continue");
  expect(await p.getByLabel("API key").count()).toBe(0);
  await p.getByRole("checkbox", { name: "OpenSubtitles" }).check();
  const open = p.getByRole("form", { name: "OpenSubtitles" });
  await open.getByLabel("API key").fill("a-real-key");
  await open.getByRole("button", { name: "Test and save" }).click();
  await visible(open.getByText("OpenSubtitles accepts it."));
  // Left by the stepper, a step that has what it needs is done all the same.
  await p.getByRole("link", { name: /^Title info/ }).click();
  await p.getByRole("link", { name: /^Subtitles\s*done$/ }).click();
  await p.getByRole("checkbox", { name: "SubDL" }).check();
  const subdl = p.getByRole("form", { name: "SubDL" });
  await subdl.getByLabel("API key").fill("a-real-key");
  await subdl.getByRole("button", { name: "Test and save" }).click();
  await visible(subdl.getByText("SubDL accepts it."));
  // Who the site is, by keyboard; then it goes one down, and stays there.
  await p.getByRole("checkbox", { name: "SubDL" }).press("Tab");
  await visible(p.getByRole("link", { name: "Get a free key" }));
  await p.keyboard.press("Escape");
  const moved = p.waitForResponse((r) => r.url().endsWith("/api/settings") && r.request().method() === "PATCH");
  await p.getByRole("button", { name: "Move SubDL" }).press("ArrowDown");
  expect((await moved).ok()).toBe(true);
  await p.reload();
  await visible(p.getByRole("button", { name: "Move SubDL" }));
  const sites = p.getByRole("list", { name: "Subtitle sites" }).getByRole("checkbox");
  expect(await sites.evaluateAll((all) => all.map((x) => x.getAttribute("aria-label")))).toEqual([
    "OpenSubtitles",
    "SubDL",
  ]);
  await leave(p, "Subtitles", "Continue");

  await leave(p, "Setup is done", "Find something to watch");
  fake.releases.push(await seed.seed("Paper.Moons.2022.1080p.WEB-DL.x264-GRP"));
  await p.getByRole("combobox").fill("paper");
  await p.getByRole("option", { name: /^Paper Moons\s*2022\b/ }).click();
  await p.waitForURL(/\/title\/tt\d+$/);
  await p.getByRole("button", { name: "Add to library", exact: true }).click();
  await own.asUser("me", "correct horse");
  const arrived = await until(async () => {
    const { rows } = await own.api<{ rows: { imdbId: string }[] }>("/api/library");
    return rows.some((r) => r.imdbId === "tt0000006") || undefined;
  });
  fake.releases.pop();
  await p.close();
  await own.stop();
  expect(arrived).toBe(true);
}, 90_000);

test("setup: every step can be passed over and says what it is for, it does not come back, and only an owner sees it", async () => {
  const own = await daemon(await bare());
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const p = await context.newPage();
  await claimIn(p, own);
  for (const [step, cost, button] of [
    ["Your media", "Downloads need both folders", "Skip"],
    ["Downloads", "Skoop finds nothing to download", "Skip"],
    ["Title info", "Get artwork and info", "Continue"],
    ["Subtitles", "Skoop fetches no subtitles", "Skip"],
  ] as const) {
    await visible(p.getByText(cost));
    await leave(p, step, button);
    await visible(p.getByRole("link", { name: new RegExp(`^${step}\\s*${button === "Skip" ? "skipped" : "done"}$`) }));
  }
  await visible(p.getByText("Skoop cannot download yet"));
  await leave(p, "Setup is done", "Go to Home");
  await p.waitForURL(`${own.url}/`);
  await visible(p.getByText("No indexer yet"));
  // The browser's Back leads into the steps again, which does not reopen setup.
  await p.goBack();
  await visible(p.getByRole("heading", { name: "Subtitles", level: 2 }));
  await p.goto(own.url);
  await visible(p.getByText("No indexer yet"));
  expect(new URL(p.url()).pathname).toBe("/");
  await context.close();

  await own.asUser("me", "correct horse", "users:write");
  await own.api("/api/users", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "kid", password: "long enough", role: "viewer" }),
  });
  const viewer = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await viewer.goto(`${own.url}/login`);
  await viewer.getByLabel("Username").fill("kid");
  await viewer.getByLabel("Password").fill("long enough");
  await viewer.getByRole("button", { name: "Sign in" }).click();
  await viewer.waitForURL(`${own.url}/`);
  await viewer.goto(`${own.url}/welcome/indexers`);
  await viewer.waitForURL(`${own.url}/`);
  await visible(viewer.getByRole("button", { name: "Search" }));
  expect(await viewer.getByRole("navigation", { name: "Steps of setup" }).count()).toBe(0);
  // Another browser of the owner: nothing is set up, so it is offered once more.
  const other = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await other.goto(`${own.url}/login`);
  await other.getByLabel("Username").fill("me");
  await other.getByLabel("Password").fill("correct horse");
  await other.getByRole("button", { name: "Sign in" }).click();
  await other.waitForURL(/\/welcome\/folders$/);
  await Promise.all([viewer.close(), other.close()]);
  await own.stop();
}, 90_000);

test("desktop: the Videos folder itself can be picked, and what was not picked goes beside it, as the page says", async () => {
  const fresh = await bare();
  const own = await daemon(fresh);
  const videos = join(fresh.dir, "Videos");
  await mkdir(videos);
  const { shell, p } = await asDesktop(
    `${own.url}/claim?token=${own.setupCode}`,
    { movies: join(videos, "Skoop", "Movies"), series: join(videos, "Skoop", "Series") },
    [{ path: videos, kind: "movies", copies: false }],
  );
  await p.getByLabel("Username").fill("me");
  await p.getByLabel("Password").fill("correct horse");
  await p.getByRole("button", { name: "Create account" }).click();
  await p.getByRole("radio", { name: /I have media/ }).click();
  await visible(p.getByText(videos, { exact: true }));
  const seriesBeside = join(fresh.dir, "Skoop", "Series");
  await visible(p.getByText(`Series go in a new folder: ${seriesBeside}`));
  await p.getByRole("button", { name: "Continue", exact: true }).click();
  await visible(p.getByRole("heading", { name: "Downloads", level: 2 }));
  await own.asUser("me", "correct horse", "settings:read");
  const { movies, series } = await own.api<Record<"movies" | "series", { paths: string[] }>>("/api/settings/library");
  expect([movies.paths, series.paths]).toEqual([[videos], [seriesBeside]]);
  await p.getByRole("link", { name: /^Your media/ }).click();
  await visible(p.getByText(seriesBeside, { exact: true }));
  await shell.close();
  await own.stop();
}, 60_000);

test("claim: the daemon's code creates the owner in the browser and signs it in", async () => {
  await page.goto(`${d.url}/claim?token=${d.setupCode}`);
  await page.getByLabel("Username").fill("owner");
  await page.getByLabel("Password").fill("correct horse");
  await page.getByRole("button", { name: "Create owner account" }).click();
  // Its folders are in config.toml, so setup has nothing to ask about them.
  await leave(page, "Downloads", "Continue");
  await leave(page, "Title info", "Continue");
  await leave(page, "Subtitles", "Continue");
  await leave(page, "Setup is done", "Find something to watch");
  await page.waitForURL(`${d.url}/`);
  await visible(page.getByRole("combobox"));
  await page.keyboard.press("Escape");
  await visible(page.getByRole("button", { name: "Search" }));
  const cookies = await skoopCookies();
  expect(cookies.map((c) => c.name).toSorted()).toEqual(["skoop_as", "skoop_at", "skoop_rt"]);
  expect(cookies.every((c) => c.httpOnly && c.sameSite === "Lax")).toBe(true);
  expect(cookies.find((c) => c.name === "skoop_rt")?.path).toBe("/oauth/token");
  await d.asUser("owner", "correct horse");
});

test("sign out clears the cookies; the login page signs back in", async () => {
  await page.getByRole("button", { name: "Your account" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  await page.waitForURL(/\/login$/);
  expect(await skoopCookies()).toEqual([]);
  await page.getByLabel("Username").fill("owner");
  await page.getByLabel("Password").fill("correct horse");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(`${d.url}/`);
  await visible(page.getByRole("button", { name: "Search" }));
});

test("tabs whose session is due at the same moment refresh in turn, with browser locks and without", async () => {
  const context = await browser.newContext();
  const first = await context.newPage();
  await first.goto(d.url);
  await first.getByLabel("Username").fill("owner");
  await first.getByLabel("Password").fill("correct horse");
  await first.getByRole("button", { name: "Sign in" }).click();
  await visible(first.getByRole("button", { name: "Your account" }));
  await first.close();
  const refreshes: number[] = [];
  context.on("response", (r) => {
    if (r.request().postData()?.includes("grant_type=refresh_token")) refreshes.push(r.status());
  });
  for (const locks of [true, false]) {
    const tabs = await Promise.all([1, 2, 3, 4].map(() => context.newPage()));
    for (const tab of tabs) {
      // Plain HTTP on a LAN address has none.
      if (!locks) await tab.addInitScript(() => Object.defineProperty(navigator, "locks", { value: undefined }));
      await tab.goto(d.url);
    }
    refreshes.length = 0;
    await tabs[0]?.evaluate(() => localStorage.removeItem("skoop.session"));
    await Promise.all(tabs.map((tab) => tab.reload()));
    await Promise.all(tabs.map((tab) => visible(tab.getByRole("button", { name: "Your account" }))));
    // A tab that began loading after another was done refreshes too, with the token that one got.
    expect(refreshes.length).toBeGreaterThan(0);
    expect(refreshes.filter((status) => status !== 200)).toEqual([]);
    await Promise.all(tabs.map((tab) => tab.close()));
  }
  await context.close();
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
  await page.goto(new URL("/library", d.url).href);
  await visible(page.getByRole("link", { name: /^Harbor Lights 2017\b.*, Movie, In library/ }));
  // The library was listed, and so scanned, before this title came.
  const video = await until(async () => {
    const { rows } = await d.api<{ rows: { imdbId: string; media?: { video: string[] } }[] }>("/api/library");
    return rows.find((r) => r.imdbId === MOVIE.imdb_id)?.media?.video;
  }, 20_000);
  expect(video).toEqual(["h264"]);
});

test("home: a title no browser decodes has Play at the top, and in the desktop app on its card too", async () => {
  for (const desktop of [false, true]) {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 800 },
      storageState: await page.context().storageState(),
    });
    // The daemon pushes the listing as it really is.
    await context.addInitScript(() => {
      const add = EventSource.prototype.addEventListener;
      Object.assign(EventSource.prototype, {
        addEventListener(this: EventSource, ...args: Parameters<typeof add>) {
          if (args[0] !== "library") add.apply(this, args);
        },
      });
    });
    if (desktop)
      await context.addInitScript(() =>
        Object.assign(window, {
          skoopDesktop: { ipc: 1, version: "e2e" },
          __TAURI__: { core: { invoke: async () => null } },
        }),
      );
    await context.route(/\/api\/library/, async (route) => {
      const response = await route.fetch();
      const listed: { rows: object[] } = await response.json();
      const media = { files: 1, probed: 1, sizeBytes: 1, hdr: false, dv: false, video: ["mpeg2video"], audio: [] };
      const rows = listed.rows.map((row) => ({ ...row, media: { ...media, dolby: false, subs: "none" } }));
      await route.fulfill({ response, json: { ...listed, rows } });
    });
    const p = await context.newPage();
    await p.goto(d.url);
    const top = p.getByRole("region", { name: MOVIE.name });
    await visible(top.getByRole("link", { name: "Details" }));
    expect(await top.locator("[data-row]").getByRole("link").allInnerTexts()).toEqual(["Play", "Details"]);
    await p.locator(".title-card").first().hover();
    await p
      .getByRole("button", { name: `More for ${MOVIE.name}` })
      .first()
      .click();
    await visible(p.getByRole("menuitem", { name: "Mark watched" }));
    expect(await p.getByRole("menuitem", { name: `Play ${MOVIE.name}` }).count()).toBe(desktop ? 1 : 0);
    await context.close();
  }
});

test("⌘K finds a catalogue title; its page offers releases by profile and Download adds a download", async () => {
  fake.releases.push(fake.stalled("Northern.Lights.2010.1080p.WEB-DL.x264-GRP"));
  await page.goto(d.url);
  await visible(page.getByRole("button", { name: "Search" }));
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox").fill("northern");

  const result = page.getByRole("option", { name: /^Northern Lights\s*2010\b/ });
  await result.click();
  await page.waitForURL(/\/title\/tt\d+$/);
  // Search animates out over the title page; until it has, its rows' buttons are on the page too.
  await result.waitFor({ state: "detached" });
  // The picker follows the profile: the x264 release fits config's default (hd), not compact (x265 only).
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Choose release" }).click();
  const picker = page.getByRole("dialog");
  await visible(picker.getByText("1 of 1 acceptable"));
  await picker.getByRole("combobox", { name: "Quality profile" }).selectOption({ label: "Compact 1080p, x265" });
  await visible(picker.getByText("1 outside this profile"));
  await page.keyboard.press("Escape");

  const added = page.waitForResponse((r) => r.url().endsWith("/api/downloads") && r.request().method() === "POST");
  await page.getByRole("button", { name: "Add to library", exact: true }).click();
  expect((await added).ok()).toBe(true);
  // The tray opened over the title; closed, the title is there.
  await visible(page.getByRole("dialog", { name: "Downloads" }));
  await page.keyboard.press("Escape");
  await visible(page.getByRole("button", { name: /^Downloading\b/ }));

  await page.goto(new URL("/library", d.url).href);
  await visible(page.getByRole("link", { name: /^Northern Lights\b.*\b2010, Movie, Downloading/ }));
});

test("settings: a key is tried when it is saved and never shown again; what config.toml sets has a lock", async () => {
  await page.goto(`${d.url}/settings/metadata`);
  await page.getByRole("checkbox", { name: "TMDB" }).check();
  const tmdb = page.getByRole("form", { name: "TMDB" });
  const key = tmdb.getByLabel("API key");
  await key.fill("wrong");
  await tmdb.getByRole("button", { name: "Test and save" }).click();
  await visible(tmdb.getByRole("alert").filter({ hasText: "TMDB says this key is wrong" }));
  await key.fill("a-real-key");
  await tmdb.getByRole("button", { name: "Test and save" }).click();
  await visible(tmdb.getByText("TMDB accepts it."));
  await page.reload();
  await visible(tmdb.getByPlaceholder("Saved, not shown"));
  expect(await page.content()).not.toContain("a-real-key");
  await tmdb.getByRole("button", { name: "Remove" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
  await tmdb.getByPlaceholder("Saved, not shown").waitFor({ state: "detached" });

  await page.goto(`${d.url}/settings/media-servers`);
  const plex = page.getByRole("form", { name: "Plex" });
  await plex.getByLabel("Address").fill("nas:32400");
  await plex.getByRole("button", { name: "Test and save" }).click();
  await visible(plex.getByRole("alert").filter({ hasText: "Fill this in too." }));
  await plex.getByLabel("Token").fill("t");
  await plex.getByRole("button", { name: "Test and save" }).click();
  await visible(plex.getByRole("alert").filter({ hasText: "must be an http(s) URL" }));

  await page.goto(`${d.url}/settings/subtitle-search`);
  const subdl = page.getByRole("form", { name: "SubDL" });
  await visible(subdl.getByLabel("Set in the config file"));
  expect(await subdl.getByLabel("API key").getAttribute("readonly")).not.toBeNull();
  // A site shows its fields once it is picked; one left out is not asked, and keeps its key.
  const open = page.getByRole("form", { name: "OpenSubtitles" });
  expect(await open.count()).toBe(0);
  await page.getByRole("checkbox", { name: "OpenSubtitles" }).check();
  await visible(open.getByLabel("API key"));
  // config.toml has SubDL's key, but not which sites to use.
  const picked = page.getByRole("checkbox", { name: "SubDL" });
  const saved = page.waitForResponse((r) => r.url().endsWith("/api/settings") && r.request().method() === "PATCH");
  await picked.uncheck();
  await subdl.waitFor({ state: "detached" });
  expect((await saved).ok()).toBe(true);
  await page.reload();
  await visible(picked);
  expect(await picked.isChecked()).toBe(false);
  await picked.check();
  await visible(subdl.getByLabel("Set in the config file"));
});

test("settings: moving asks first, a refused value says why beside its field, a title gets a profile of its own", async () => {
  const saved = async (key: string) => {
    const { settings } = await d.api<{ settings: { key: string; value?: unknown }[] }>("/api/settings");
    return settings.find((x) => x.key === key)?.value;
  };
  await d.asUser("owner", "correct horse", "settings:read");
  await page.goto(`${d.url}/settings/downloads`);
  const after = page.getByRole("form", { name: "After a download" });
  await after.getByLabel("Into the library").selectOption("move");
  await after.getByRole("button", { name: "Save" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Cancel" }).click();
  expect(await saved("handoff.strategy")).toBe("hardlink");

  await page.goto(`${d.url}/settings/library`);
  const naming = page.getByRole("form", { name: "Folder and file names" });
  await naming.getByRole("button", { name: "Advanced" }).click();
  await naming.getByLabel("Your own names for movies").fill("{nonsense}.{ext}");
  await naming.getByRole("button", { name: "Save" }).click();
  await visible(naming.getByRole("alert"));
  expect(await saved("naming.movie")).toBeUndefined();

  await page.goto(`${d.url}/settings/quality`);
  await page.getByRole("button", { name: "Edit 1080p", exact: true }).click();
  const editor = page.getByRole("dialog");
  await editor.getByRole("button", { name: "Advanced" }).click();
  const most = editor.getByLabel("1080p: at most");
  await most.fill("");
  await most.pressSequentially("10.05");
  expect(await most.inputValue()).toBe("10.05");
  await editor.getByRole("button", { name: "Save" }).click();
  await editor.waitFor({ state: "detached" });
  const { profiles } = await d.api<{ profiles: { id: string; rules: { bitrate: unknown } }[] }>(
    "/api/settings/quality",
  );
  expect(profiles.find((x) => x.id === "hd")?.rules.bitrate).toMatchObject({ "1080p": { max: 10.05 } });
  await page.getByRole("button", { name: "Undo changes to 1080p" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Reset" }).click();
  await page.getByText("Built in, changed by you").waitFor({ state: "detached" });
  await page.getByLabel("Add a title").selectOption({ label: MOVIE.name });
  await page.getByRole("button", { name: "Add", exact: true }).last().click();
  await page.getByLabel(`Profile of ${MOVIE.name}`).selectOption("compact");
  await until(async () => (await saved(`titles.${MOVIE.imdb_id}.quality`)) === "compact" || undefined);
  expect(await saved(`titles.${MOVIE.imdb_id}.quality`)).toBe("compact");
  await page.getByRole("button", { name: `Remove ${MOVIE.name}` }).click();
  await page.getByLabel(`Profile of ${MOVIE.name}`).waitFor({ state: "detached" });
  await d.asUser("owner", "correct horse");
});

test("settings: a provider is asked before it is saved and works after a restart; what would shut the owner out is asked about", async () => {
  const mine = await home(fake.url);
  const first = await daemon(mine);
  await first.claim("me", "correct horse");
  const context = await browser.newContext();
  const p = await context.newPage();
  await p.goto(`${first.url}/settings/sign-in`);
  await p.getByLabel("Username").fill("me");
  await p.getByLabel("Password").fill("correct horse");
  await p.getByRole("button", { name: "Sign in" }).click();
  await p.getByRole("button", { name: "Set up" }).click();
  const provider = p.getByRole("form", { name: "Sign in with your own provider" });
  const save = provider.getByRole("button", { name: "Save" });
  const question = p.getByRole("alertdialog");
  const answer = (name: string) => question.getByRole("button", { name }).click();
  await provider.getByLabel("Its address").fill(`${fake.url}/nobody-here`);
  await provider.getByLabel("Client ID").fill(fake.idp.clientId);
  await provider.getByLabel("Client secret").fill(fake.idp.clientSecret);
  await save.click();
  await visible(question.getByText("Everyone with an account at"));
  await answer("Save anyway");
  await visible(question.getByText("The provider did not answer as one"));
  await answer("Cancel");

  await provider.getByLabel("Its address").fill(`${fake.idp.issuer}/`);
  await save.click();
  await answer("Save anyway");
  await visible(provider.getByRole("alert").filter({ hasText: `This provider calls itself ${fake.idp.issuer}` }));

  await provider.getByLabel("Its address").fill(fake.idp.issuer);
  await save.click();
  await answer("Save anyway");
  await visible(provider.getByText("Saved, and waiting for Skoop to restart.").first());

  await p.goto(`${first.url.replace("127.0.0.1", "localhost")}/settings/network`);
  await p.getByLabel("Username").fill("me");
  await p.getByLabel("Password").fill("correct horse");
  await p.getByRole("button", { name: "Sign in" }).click();
  await p.getByLabel("Addresses people open Skoop on").fill("https://skoop.example");
  await p.getByRole("button", { name: "Save" }).click();
  await visible(question.getByText(`Skoop then refuses ${new URL(p.url()).origin}`));
  await answer("Cancel");
  await first.stop();

  const second = await daemon(mine);
  await context.clearCookies();
  await p.goto(`${second.url}/login`);
  await visible(p.getByRole("button", { name: /^Sign in with/ }).or(p.getByRole("link", { name: /^Sign in with/ })));
  await context.close();
  await second.stop();
}, 90_000);

test("settings: the owner adds an indexer that searches at once, checks the system, adds a user", async () => {
  await page.goto(`${d.url}/settings/indexers`);
  // config.toml's indexer is listed and read-only; the fresh daemon knows no other.
  await visible(page.getByLabel("fake is set in the config file"));
  const box = page.getByLabel("Paste indexer addresses, one per line");
  await box.fill(
    [
      "http://json.fake/json-search?q=harbor",
      "http://xml.fake/rss-search?q=harbor",
      "http://page.fake/web-page?q=harbor",
    ].join("\n"),
  );
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await visible(page.getByRole("switch", { name: "json enabled" }));
  await visible(page.getByRole("switch", { name: "xml enabled" }));
  // The one that cannot work is there once, with why in a few words; nothing else on the page explains anything.
  const refused = page.getByRole("button", { name: /^page\.fake.* Only a web page$/ });
  await visible(refused);
  expect(await page.getByRole("listitem").filter({ hasText: "page.fake" }).count()).toBe(1);
  expect(await box.inputValue()).toBe("");
  expect(await page.getByText("This is a web page").count()).toBe(0);
  // No restart: the next search already asks all three, and each has the same releases.
  type Outcomes = { outcomes: { indexer: string; releases: number; error?: string }[] };
  const outcomes = async () =>
    (await d.api<Outcomes>(`/api/items/${MOVIE.imdb_id}/candidates`)).outcomes.toSorted((a, b) =>
      a.indexer.localeCompare(b.indexer),
    );
  const all = await outcomes();
  expect(all.map((o) => o.indexer)).toEqual(["fake", "json", "xml"]);
  expect(all.map((o) => o.error)).toEqual([undefined, undefined, undefined]);
  expect(new Set(all.map((o) => o.releases)).size).toBe(1);
  expect(all[0]?.releases).toBeGreaterThan(0);

  // By keyboard: the line opens the whole story, Escape goes back to it, Enter tries the address as corrected.
  await refused.focus();
  await page.keyboard.press("Enter");
  await visible(page.getByRole("dialog").getByText("This is a web page, not results Skoop can read."));
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  expect(await refused.evaluate((el) => el === document.activeElement)).toBe(true);
  await page.keyboard.press("Enter");
  await page.getByLabel("Address", { exact: true }).fill("http://fixed.fake/json-search?q=harbor");
  await page.keyboard.press("Enter");
  await visible(page.getByRole("switch", { name: "fixed enabled" }));
  expect(await refused.count()).toBe(0);
  const remove = async (name: string) => {
    await page.getByRole("button", { name: `${name} Works` }).click();
    await page.getByRole("button", { name: "Remove" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove" }).click();
    await page.getByRole("switch", { name: `${name} enabled` }).waitFor({ state: "detached" });
  };
  await remove("fixed");

  // Each Test in a line's sheet reaches the line.
  const answers = [false, true];
  await page.route("**/api/indexers/test", (route) => {
    const ok = answers.shift() ?? true;
    const check = ok ? { ok, detail: "3 results" } : { ok, code: "indexer_unreachable", params: { host: "json.fake" } };
    return route.fulfill({ json: { name: "json", ...check } });
  });
  await page.getByRole("button", { name: "json Works" }).click();
  await page.getByRole("button", { name: "Test" }).click();
  await visible(page.getByRole("dialog").getByText("Skoop can't reach json.fake."));
  await page.getByRole("button", { name: "Test" }).click();
  await visible(page.getByRole("dialog").getByText("3 results"));
  await page.getByRole("button", { name: "Close" }).click();
  await visible(page.getByRole("button", { name: "json Works" }));
  // One that was off when the daemon started has no check, and gets one when it is switched on.
  await page.getByRole("switch", { name: "json enabled" }).click();
  await page.route("**/api/indexers", async (route) => {
    const res = await route.fetch();
    const listed: { name: string; check?: unknown }[] = await res.json();
    await route.fulfill({ json: listed.map((x) => (x.name === "json" ? { ...x, check: undefined } : x)) });
  });
  await page.reload();
  await visible(page.getByRole("button", { name: "json Off" }));
  await page.getByRole("switch", { name: "json enabled" }).click();
  await visible(page.getByRole("button", { name: "json Works" }));
  await page.unroute("**/api/indexers");
  await page.unroute("**/api/indexers/test");

  // What Skoop cannot make out is set up by hand.
  await box.fill("http://odd.fake/browse");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: /^odd\.fake.* Not a search$/ }).click();
  await page.getByRole("button", { name: "Set up by hand" }).click();
  await page.getByLabel("Name").fill("odd");
  await page.getByLabel("Search URL").fill("http://odd.fake/json-search?q={query}");
  await page.getByLabel("Items").fill("data.torrents");
  await page.getByLabel("Title", { exact: true }).fill("name");
  await page.getByLabel("Info hash").fill("info_hash");
  await page.getByRole("button", { name: "Save" }).click();
  await visible(page.getByRole("switch", { name: "odd enabled" }));
  expect(await page.getByText("odd.fake").count()).toBe(0);
  await remove("odd");

  await page.getByRole("button", { name: "json Works" }).click();
  expect(await page.getByLabel("Info hash").count()).toBe(0);
  await page.getByRole("button", { name: "Advanced" }).click();
  expect(await page.getByLabel("Info hash").inputValue()).toBe("info_hash");
  await page.getByRole("button", { name: "Test" }).click();
  await visible(page.getByRole("dialog").getByText(/\d+ results? for/));
  await page.getByRole("button", { name: "Close" }).click();
  // The page never has an API key: saved without one, the key stays; the copy has it.
  await box.fill("http://nab.fake/torznab/api?apikey=k3y");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await visible(page.getByRole("switch", { name: "nab enabled" }));
  await page.getByRole("button", { name: "nab Works" }).click();
  expect(await page.getByLabel("API key").inputValue()).toBe("");
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.getByRole("button", { name: "Copy all" }).click();
  await visible(page.getByText("The list holds your API keys", { exact: false }));
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "http://nab.fake/torznab/api?apikey=k3y#",
  );
  await page.getByRole("switch", { name: "nab enabled" }).click();
  await page.getByRole("switch", { name: "json enabled" }).click();
  await page.getByRole("switch", { name: "xml enabled" }).click();
  await until(async () => ((await outcomes()).length === 1 ? true : undefined), 10_000);

  await page.getByRole("tab", { name: "System" }).click();
  await visible(page.getByRole("status").filter({ hasText: /Local checks pass|failed/ }));
  // Indexers are only asked for on demand.
  expect(await page.getByText("fake", { exact: true }).count()).toBe(0);
  await page.getByRole("button", { name: "Check services" }).click();
  await visible(page.getByText("fake", { exact: true }));

  await page.getByRole("tab", { name: "Users" }).click();
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByLabel("Username").fill("kid");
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

  // Opened before, so it only learns of the new titles from the daemon.
  const tab = await browser.newContext({ storageState: await page.context().storageState() });
  const wall = await tab.newPage();
  await wall.goto(new URL("/library", d.url).href);
  await visible(wall.getByRole("link", { name: /^Harbor Lights/ }));
  await page.getByRole("button", { name: "Organize 2 folders" }).click();
  await visible(page.getByText("2 organized · 0 failed · 0 skipped"));
  await visible(wall.getByRole("link", { name: /^Saltmarsh\b.*\b1 season\b/ }));
  await tab.close();
  const library = await d.api<{ rows: { imdbId: string }[] }>("/api/library");
  expect(library.rows.map((r) => r.imdbId)).toEqual(expect.arrayContaining(["tt0000015", "tt0000017"]));
  expect(cspViolations).toEqual([]);
});

test("organize: a viewer opening its URL lands on Settings › General", async () => {
  const viewer = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  await viewer.goto(`${d.url}/login`);
  await viewer.getByLabel("Username").fill("kid");
  await viewer.getByLabel("Password").fill("long enough");
  await viewer.getByRole("button", { name: "Sign in" }).click();
  await viewer.waitForURL(`${d.url}/`);
  await viewer.goto(`${d.url}/settings/library/organize`);
  await viewer.waitForURL(`${d.url}/settings`);
  await visible(viewer.getByRole("heading", { name: "General" }));
  await viewer.close();
});

test("desktop: the wheel scrolls Home with the pointer over a row or the genres, and the page does not bounce", async () => {
  const p = await browser.newPage({
    viewport: { width: 1280, height: 400 },
    storageState: await page.context().storageState(),
  });
  await p.addInitScript(() =>
    document.addEventListener("DOMContentLoaded", () => (document.documentElement.dataset.desktop = "windows")),
  );
  await p.goto(d.url);
  for (const row of [
    p.locator(".title-row").first(),
    p.getByRole("region", { name: "Browse by genre" }).locator("ul"),
  ]) {
    await visible(row);
    await p.evaluate(() => scrollTo(0, 0));
    await row.hover();
    const from = await p.evaluate(() => scrollY);
    // Up when Playwright had to scroll the row into view, else down.
    await p.mouse.wheel(0, from > 0 ? -100 : 100);
    expect(await until(async () => ((await p.evaluate(() => scrollY)) !== from ? true : undefined), 5000)).toBe(true);
  }
  await p.goto(`${d.url}/settings`);
  await visible(p.getByRole("heading", { name: "General" }));
  const bounce = await p.evaluate(() =>
    [document.documentElement, document.querySelector("[data-page]")].map(
      (el) => el && getComputedStyle(el).overscrollBehavior,
    ),
  );
  expect(bounce).toEqual(["none", "none"]);
  await p.close();
});

// What packages/desktop's init script puts in a page on Windows, `tag` as an
// older server's page is without. `calls` is every command the page sent.
const onWindows = async (path: string, tag = true) => {
  const context = await browser.newContext({
    viewport: { width: 720, height: 600 },
    storageState: await page.context().storageState(),
  });
  if (!tag)
    await context.route(`${d.url}${path}`, async (route) => {
      const response = await route.fetch();
      const body = (await response.text()).replace(/<meta name="skoop-title-bar"[^>]*>/, "");
      await route.fulfill({ response, body });
    });
  await context.addInitScript(() => {
    const calls: string[] = [];
    const invoke = async (cmd: string) => {
      calls.push(cmd);
    };
    Object.assign(window, {
      calls,
      skoopDesktop: { ipc: 1, version: "e2e" },
      __TAURI__: { core: { invoke }, event: { listen: async () => () => {} } },
      __TAURI_INTERNALS__: { invoke },
    });
    document.addEventListener(
      "readystatechange",
      () => {
        const root = document.documentElement;
        root.dataset.desktop = "windows";
        // The app's scroll bars lie over the page (tauri.conf.json); Chromium on Linux keeps room for its own, even hidden.
        root.style.scrollbarGutter = "auto";
      },
      { once: true },
    );
  });
  await context.addInitScript(await Bun.file(join(import.meta.dir, "../packages/desktop/src/titlebar.js")).text());
  const p = await context.newPage();
  const refused: string[] = [];
  p.on("console", (m) => {
    if (/Content[- ]Security[- ]Policy/i.test(m.text())) refused.push(m.text());
  });
  await p.goto(d.url + path);
  const calls = async () => {
    const seen: unknown = await p.evaluate(() => Reflect.get(window, "calls"));
    return Array.isArray(seen) ? seen.map(String) : [];
  };
  return { context, p, calls, refused };
};

// The shell's list of servers, as packages/desktop answers for it; `calls` is what was asked of it.
type Shelf = { builtin: boolean; servers: { name: string; url: string }[]; current?: string };
const withServers = async (shelf: Shelf, { old, list = true }: { old?: string; list?: boolean } = {}) => {
  const context = await browser.newContext({ storageState: await page.context().storageState() });
  await context.addInitScript(
    ({ kept, stored, listing }) => {
      if (stored && !sessionStorage.getItem("seeded")) localStorage.setItem("skoop.connection", stored);
      sessionStorage.setItem("seeded", "1");
      const calls: string[] = [];
      const now = { ...kept };
      const invoke = async (cmd: string, args: { server?: string; on?: boolean; mode?: string; url?: string } = {}) => {
        calls.push(`${cmd} ${JSON.stringify(args)}`);
        if (cmd === "connections") return listing ? now : Promise.reject("Command connections not found");
        if (cmd === "server_info") return { mode: "server", url: now.current };
        if (cmd === "set_builtin") now.builtin = args.on === true;
        if (cmd === "forget_server") now.servers = now.servers.filter((s) => s.url !== args.server);
        if (cmd === "adopt") now.current = args.url;
        if (cmd === "servers") return [{ name: "Attic", host: "attic.local", address: "192.168.1.9", port: 5700 }];
        if (cmd === "connect" || cmd === "switch_to") return Promise.reject(`${args.server}: no answer`);
      };
      Object.assign(window, {
        calls,
        skoopDesktop: { ipc: 1, version: "e2e" },
        __TAURI__: { core: { invoke }, event: { listen: async () => () => {} } },
      });
    },
    { kept: shelf, stored: old, listing: list },
  );
  const p = await context.newPage();
  const calls = async () => {
    const seen: unknown = await p.evaluate(() => Reflect.get(window, "calls"));
    return (Array.isArray(seen) ? seen.map(String) : []).filter((c) => !/^(connections|servers|server_info) /.test(c));
  };
  return { context, p, calls };
};
const CONNECT_PAGE = `file://${join(import.meta.dir, "../packages/desktop/ui/index.html")}`;
const [MEDIA, ATTIC] = [
  { name: "media", url: "https://media.example.com" },
  { name: "attic", url: "http://192.168.1.9:5700" },
];

test("desktop: Settings lists the servers used before, to switch to and forget, and turns the built-in one on", async () => {
  const { context, p, calls } = await withServers({ builtin: false, servers: [MEDIA, ATTIC], current: MEDIA.url });
  await p.goto(`${d.url}/settings/server`);
  const rows = p.getByRole("tabpanel").getByRole("listitem");
  await visible(rows.first());
  expect((await rows.allInnerTexts()).map((t) => t.replace(/\s+/g, " ").trim())).toEqual([
    "This computer",
    `media ${MEDIA.url}`,
    `attic ${ATTIC.url}`,
  ]);
  // The one showing is neither switched to nor forgotten.
  expect(await rows.nth(1).getByRole("button").count()).toBe(0);
  await p.getByRole("switch", { name: "Run Skoop on this computer" }).click();
  await visible(p.getByRole("switch", { name: "Run Skoop on this computer", checked: true }));
  await rows.nth(2).getByRole("button", { name: "attic" }).first().click();
  await visible(p.getByText(`${ATTIC.url}: no answer`));
  await p.getByRole("button", { name: "Forget attic" }).click();
  await rows.nth(2).waitFor({ state: "detached" });
  await p.getByRole("button", { name: "Add a server" }).click();
  expect(await calls()).toEqual([
    'set_builtin {"on":true}',
    `switch_to {"server":"${ATTIC.url}"}`,
    `forget_server {"server":"${ATTIC.url}"}`,
    'switch_server {"add":true}',
  ]);
  await context.close();
});

test("desktop: in an app from before the list, Settings names the server and still leads to another", async () => {
  const { context, p, calls } = await withServers({ builtin: false, servers: [], current: MEDIA.url }, { list: false });
  await p.goto(`${d.url}/settings/server`);
  await visible(p.getByText(MEDIA.url));
  expect(await p.getByRole("switch").count()).toBe(0);
  await p.getByRole("button", { name: "Add a server" }).click();
  expect(await calls()).toEqual(['switch_server {"add":true}']);
  await context.close();
});

test("desktop: the connect page lists the servers used before, and adds one found on the network by its name", async () => {
  const { context, p, calls } = await withServers({ builtin: true, servers: [MEDIA] });
  await p.goto(`${CONNECT_PAGE}?switch`);
  await visible(p.getByRole("heading", { name: "Your servers" }));
  await p.getByRole("button", { name: `media ${MEDIA.url}` }).click();
  await visible(p.getByText(`${MEDIA.url}: no answer`));
  await p.getByRole("switch", { name: "Run Skoop on this computer", checked: true }).click();
  await visible(p.getByRole("switch", { name: "Run Skoop on this computer", checked: false }));
  await p.getByRole("button", { name: "Add a server" }).click();
  await p.getByRole("button", { name: /^Attic/ }).click();
  await p.getByRole("button", { name: "Connect", exact: true }).click();
  await visible(p.getByText(`${ATTIC.url}: no answer`));
  await p.getByRole("button", { name: "Back" }).click();
  await p.getByRole("button", { name: "Forget media" }).click();
  await p.getByRole("button", { name: "Forget media" }).waitFor({ state: "detached" });
  expect(await calls()).toEqual([
    `connect {"server":"${MEDIA.url}","auto":false}`,
    'set_builtin {"on":false}',
    `connect {"server":"${ATTIC.url}","name":"Attic","auto":false}`,
    `forget_server {"server":"${MEDIA.url}"}`,
  ]);
  await context.close();
});

test("desktop: on the connect page a server is either picked or typed in, and the last one counts", async () => {
  const { context, p, calls } = await withServers({ builtin: false, servers: [] });
  await p.goto(CONNECT_PAGE);
  await p.getByRole("radio", { name: "Connect to a server" }).check();
  const attic = (pressed: boolean) => p.getByRole("button", { name: "Attic", pressed });
  const address = p.getByRole("textbox", { name: "Address" });
  const connect = p.getByRole("button", { name: "Connect", exact: true });
  await attic(false).click();
  await visible(attic(true));
  await address.fill("media.example.com");
  await visible(attic(false));
  await connect.click();
  await visible(p.getByText("media.example.com: no answer"));
  await attic(false).click();
  await visible(attic(true));
  expect(await address.inputValue()).toBe("");
  await connect.click();
  await visible(p.getByText(`${ATTIC.url}: no answer`));
  // Looking again lets go of the pick: its row may not come back.
  await p.getByRole("button", { name: "Look again" }).click();
  await visible(attic(false));
  expect(await connect.isDisabled()).toBe(true);
  expect(await calls()).toEqual([
    'connect {"server":"media.example.com","auto":false}',
    `connect {"server":"${ATTIC.url}","name":"Attic","auto":false}`,
  ]);
  await context.close();
});

test("desktop: the connect page hands its own old choice to the app once, and connects to it", async () => {
  const old = JSON.stringify({ mode: "server", url: "media.example.com" });
  const { context, p, calls } = await withServers({ builtin: false, servers: [] }, { old });
  await p.goto(CONNECT_PAGE);
  await visible(p.getByRole("alert").getByText("media.example.com isn’t answering"));
  expect(await calls()).toEqual([
    'adopt {"mode":"server","url":"media.example.com"}',
    'connect {"server":"media.example.com","auto":true}',
  ]);
  await p.reload();
  await visible(p.getByRole("radio", { name: "Set up Skoop here" }));
  expect(await calls()).toEqual([]);
  await context.close();
});

test("desktop: on Windows the page has the window's buttons, and its own top bar leaves room for them", async () => {
  const { context, p, calls, refused } = await onWindows("/");
  const button = (name: string) => p.getByRole("button", { name, exact: true });
  await visible(button("Your account"));
  expect(await calls()).toContain("own_title_bar");
  const edges = await Promise.all(
    ["Your account", "Skoop menu", "Minimize", "Maximize", "Close"].map((name) => button(name).boundingBox()),
  );
  edges.slice(1).forEach((box, i) => {
    const before = edges[i];
    expect((before?.x ?? 0) + (before?.width ?? 0)).toBeLessThanOrEqual(box?.x ?? 0);
  });
  // The corner itself closes.
  await p.mouse.click(719, 0);
  for (const name of ["Skoop menu", "Minimize", "Maximize"]) await button(name).click();
  expect((await calls()).filter((c) => /app_menu|window\|(?!is_)/.test(c))).toEqual([
    "plugin:window|close",
    "app_menu",
    "plugin:window|minimize",
    "plugin:window|internal_toggle_maximize",
  ]);
  await p.goto(`${d.url}/title/${MOVIE.imdb_id}/play/movie`);
  const back = await button("Close player").boundingBox();
  expect(back?.x).toBeLessThan(100);
  expect(refused).toEqual([]);
  await context.close();
});

test("desktop: an older server's page asks for no title bar of its own, and still has the app's shortcuts", async () => {
  const { context, p, calls } = await onWindows("/", false);
  await visible(p.getByRole("button", { name: "Your account" }));
  await p.keyboard.press("Control+,");
  await p.keyboard.press("Control+Shift+S");
  expect(await p.getByRole("button", { name: "Minimize", exact: true }).count()).toBe(0);
  const sent = await calls();
  expect(sent).not.toContain("own_title_bar");
  expect(sent.filter((c) => c === "open_settings" || c === "switch_server")).toEqual([
    "open_settings",
    "switch_server",
  ]);
  await context.close();
});

test("a page over the library has its scroll bar at the window's edge, and the library under it stays put", async () => {
  const classic = await chromium.launch({
    ignoreDefaultArgs: ["--hide-scrollbars"],
    args: ["--disable-features=OverlayScrollbar"],
  });
  const context = await classic.newContext({
    viewport: { width: 1280, height: 400 },
    storageState: await page.context().storageState(),
  });
  const p = await context.newPage();
  await p.goto(d.url);
  const header = p.locator("#root header").first();
  const right = () => header.evaluate((el) => el.getBoundingClientRect().right);
  const pageOver = p.locator("[data-page]");
  await visible(p.getByRole("button", { name: "Your account" }));
  const before = await right();
  expect(before).toBeLessThan(1280);

  await p.getByRole("button", { name: "Your account" }).click();
  await visible(p.getByRole("menuitem", { name: "Settings" }));
  expect(await right()).toBe(before);
  await p.getByRole("menuitem", { name: "Settings" }).click();
  await visible(p.getByRole("heading", { name: "General" }));
  expect(await pageOver.evaluate((el) => [el.getBoundingClientRect().right, el.clientWidth])).toEqual([1280, before]);
  expect(await right()).toBe(before);

  // One page straight to another, then out.
  await p.getByRole("tab", { name: "Library" }).click();
  await p.getByRole("link", { name: "Review…" }).click();
  await p.getByRole("button", { name: "Settings" }).click();
  await visible(p.getByRole("tab", { name: "Library" }));
  await p.getByRole("button", { name: "Back" }).click();
  await pageOver.first().waitFor({ state: "detached" });
  expect(await right()).toBe(before);
  expect(await p.evaluate(() => getComputedStyle(document.body).overflow)).toBe("visible");

  // A title's ground is a layer of its own, which must not cover the bar.
  await p.goto(`${d.url}/title/${MOVIE.imdb_id}`);
  await visible(p.getByRole("heading", { name: MOVIE.name }));
  expect(
    await pageOver
      .locator("> [aria-hidden]")
      .first()
      .evaluate((el) => el.getBoundingClientRect().right),
  ).toBe(before);
  await pageOver.getByRole("button", { name: "Your account" }).click();
  await visible(p.getByRole("menuitem", { name: "Settings" }));
  expect(await right()).toBe(before);
  await classic.close();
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

test("mini player: closing the player stops it, unless the setting keeps it going in the corner", async () => {
  const titleUrl = `${d.url}/title/${MOVIE.imdb_id}`;
  const corner = page.getByRole("region", { name: "Mini player" });
  await page.evaluate(() => localStorage.setItem("skoop.prefs", JSON.stringify({ miniPlayer: true })));
  await page.goto(`${titleUrl}/play/movie`);
  await page.locator("video").waitFor({ state: "attached", timeout: 10_000 });
  await page.getByRole("button", { name: "Close player" }).click();
  await page.waitForURL(titleUrl);
  await corner.locator("video").waitFor({ state: "attached", timeout: 10_000 });
  await corner.getByRole("button", { name: "Close mini player" }).click();
  await page.locator("video").waitFor({ state: "detached", timeout: 10_000 });

  await page.evaluate(() => localStorage.removeItem("skoop.prefs"));
  await page.goto(`${titleUrl}/play/movie`);
  await page.locator("video").waitFor({ state: "attached", timeout: 10_000 });
  await page.getByRole("button", { name: "Close player" }).click();
  await page.waitForURL(titleUrl);
  await page.locator("video").waitFor({ state: "detached", timeout: 10_000 });
});

test("desktop: mpv plays the file, closing the player stops it, and Settings offers neither corner nor pop-out", async () => {
  const shell = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    storageState: await page.context().storageState(),
  });
  await shell.addInitScript(() => {
    const sent: string[] = [];
    const invoke = async (cmd: string, args: { args?: string[] }) => {
      if (cmd === "mpv_command") sent.push(args.args?.[0] ?? "");
      return null;
    };
    const listen = async (_: string, on: unknown) => {
      Object.assign(window, { hear: on });
      return () => {};
    };
    Object.assign(window, {
      sent,
      skoopDesktop: { ipc: 1, version: "e2e" },
      __TAURI__: { core: { invoke }, event: { listen } },
    });
  });
  const p = await shell.newPage();
  const sent = () => p.evaluate(() => String(Reflect.get(window, "sent")));
  await p.goto(`${d.url}/title/${MOVIE.imdb_id}/play/movie`);
  await until(async () => ((await sent()).includes("loadfile") ? true : undefined), 10_000);
  const through = p.locator("[data-mpv]");
  expect(await through.count()).toBe(0);
  await p.evaluate(() =>
    ["file-loaded", "playback-restart"].forEach((kind) => Reflect.get(window, "hear")({ payload: { kind } })),
  );
  await through.waitFor({ state: "attached", timeout: 10_000 });
  await p.getByRole("button", { name: "Close player" }).click();
  await p.waitForURL(`${d.url}/title/${MOVIE.imdb_id}`);
  await until(async () => ((await sent()).endsWith("stop") ? true : undefined), 10_000);
  expect(await p.getByRole("region", { name: "Mini player" }).count()).toBe(0);

  await p.goto(`${d.url}/settings`);
  await visible(p.getByRole("tab", { name: "Server" }));
  expect(await p.getByRole("switch", { name: "Keep playing when leaving the player" }).count()).toBe(0);
  await shell.close();
});

test("desktop: a shell that refuses the player's commands is named, not waited for, and Try again asks it again", async () => {
  const shell = await browser.newContext({ storageState: await page.context().storageState() });
  await shell.addInitScript(() => {
    const state = { refusing: true, loads: 0 };
    const answer = async (cmd: string, args?: { args?: string[] }) => {
      if (state.refusing) return Promise.reject(`Command ${cmd} not allowed by ACL`);
      if (args?.args?.[0] === "loadfile") state.loads++;
      return () => {};
    };
    Object.assign(window, {
      state,
      skoopDesktop: { ipc: 1, version: "e2e" },
      __TAURI__: { core: { invoke: answer }, event: { listen: () => answer("listen") } },
    });
  });
  const p = await shell.newPage();
  await p.goto(`${d.url}/title/${MOVIE.imdb_id}/play/movie`);
  const refusal = p.getByText("The desktop app could not play this: Command listen not allowed by ACL");
  await visible(refusal);
  expect(await p.locator("[data-mpv]").count()).toBe(0);
  await p.evaluate(() => Object.assign(Reflect.get(window, "state"), { refusing: false }));
  await p.getByRole("button", { name: "Try again" }).click();
  await refusal.waitFor({ state: "detached", timeout: 10_000 });
  await p.waitForFunction(() => Reflect.get(window, "state").loads === 1, undefined, { timeout: 10_000 });
  await shell.close();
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

test("skipping: presses add up on the bar and land once, Escape goes back; the volume carries on into the next episode", async () => {
  const episode = (n: number) => `Quiet.Signal.S01E0${n}.1080p.WEB-DL.x264-GRP`;
  const film = await seed.film(90);
  fake.releases.push(...(await Promise.all([1, 2, 3].map((n) => seed.seed(episode(n), film)))));
  expect((await skoop(h, "download", SHOW.imdb_id, "--season", "1", "--yes")).code).toBe(0);
  const onDisk = async () =>
    (await d.api<{ downloading?: unknown }[]>(`/api/items/${SHOW.imdb_id}/files`)).filter((f) => !f.downloading).length;
  expect(await until(async () => ((await onDisk()) === 3 ? true : undefined), 60_000)).toBe(true);

  const video = () =>
    page.evaluate(() => {
      const v = document.querySelector("video");
      return { at: v?.currentTime ?? 0, paused: v?.paused ?? true, volume: v?.volume };
    });
  const playing = () =>
    page.waitForFunction(() => document.querySelector("video")?.paused === false, undefined, { timeout: 10_000 });
  await page.goto(`${d.url}/title/${SHOW.imdb_id}/play/S01E01`);
  // Headless autoplay may be refused, which the button in the middle says; paused alone may be a start still buffering.
  await page.waitForFunction(
    () => document.querySelector("video")?.paused === false || document.querySelector('[data-nav="center"]'),
    undefined,
    { timeout: 15_000 },
  );
  if (await page.locator('[data-nav="center"]').count()) await page.keyboard.press("k");
  await playing();

  const reports: { position?: number }[] = [];
  page.on("request", (r) => {
    if (r.url().endsWith(`/api/watch/${SHOW.imdb_id}/S01E01`) && r.method() === "PUT") reports.push(r.postDataJSON());
  });
  const from = (await video()).at;
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("l");
  await visible(page.getByText("Forward 20 seconds"));
  // Held, picture and all, and nobody is told it paused.
  expect((await video()).paused).toBe(true);
  expect(reports).toEqual([]);
  await playing();
  expect((await video()).at).toBeGreaterThanOrEqual(from + 20);

  const back = (await video()).at;
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Escape");
  await playing();
  expect((await video()).at).toBeLessThan(back + 5);

  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("n");
  await page.waitForURL(/\/play\/S01E02/);
  // Left at a quarter of the way: a position, not watched.
  expect(reports.length).toBeGreaterThan(0);
  expect(reports.filter((r) => "watched" in r)).toEqual([]);
  await page.waitForFunction(() => document.querySelector("video")?.volume === 0.95, undefined, { timeout: 10_000 });
  expect(cspViolations).toEqual([]);
}, 90_000);

test("specials come last: Next goes on to one after the last episode, and ends there", async () => {
  const show = join(h.dir, "Series", "Quiet Signal (2021) [imdbid-tt0000002]");
  const special = join(show, "Season 00", "Quiet Signal S00E01.mkv");
  const keys = async () => (await d.api<{ key: string }[]>(`/api/items/${SHOW.imdb_id}/files`)).map((f) => f.key);
  await mkdir(join(show, "Season 00"));
  await copyFile(join(show, "Season 01", "Quiet Signal S01E03.mkv"), special);
  expect(await until(async () => ((await keys()).includes("S00E01") ? true : undefined), 20_000)).toBe(true);

  await page.goto(`${d.url}/title/${SHOW.imdb_id}/play/S01E03`);
  await page.getByRole("button", { name: /^Next episode/ }).waitFor({ state: "attached", timeout: 15_000 });
  await page.keyboard.press("n");
  await page.waitForURL(/\/play\/S00E01/);
  await page.getByRole("button", { name: "Subtitles" }).first().waitFor({ state: "attached", timeout: 15_000 });
  expect(await page.getByRole("button", { name: /^Next episode/ }).count()).toBe(0);

  await rm(join(show, "Season 00"), { recursive: true });
  expect(await until(async () => ((await keys()).includes("S00E01") ? undefined : true), 20_000)).toBe(true);
}, 60_000);

test("delete season: the season menu asks first, then the episodes on disk go", async () => {
  const files = () => d.api<{ downloading?: unknown }[]>(`/api/items/${SHOW.imdb_id}/files`);
  const onDisk = async () => (await files()).filter((f) => !f.downloading).length;
  expect(await until(async () => ((await onDisk()) === 3 ? true : undefined), 60_000)).toBe(true);

  await page.goto(`${d.url}/title/${SHOW.imdb_id}`);
  await page.getByRole("button", { name: "More for season 1" }).click();
  await page.getByRole("menuitem", { name: "Delete season" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Delete season 1?" });
  await visible(confirm.getByText("Its 3 episodes on disk are deleted."));
  await confirm.getByRole("button", { name: "Delete" }).click();
  await visible(page.getByText("Deleted Season 1"));
  expect(await files()).toEqual([]);
  await visible(page.getByRole("region", { name: "Season 1, 0 of 4 in library" }));
});
