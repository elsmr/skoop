import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { type Browser, chromium, type Locator, type Page } from "playwright";
import { daemon, fakes, home, MOVIE, ROOT, seeder, skoop, TWINS, until } from "./harness";

const fake = fakes();
const seed = await seeder();
const h = await home(fake.url);
// The daemon reads the asset pack at startup: install first, then boot.
const pack = join(ROOT, "packages/web/skoop-web-0.1.0.tar.gz");
const installed = await skoop(h, "extension", "install", pack);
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
  expect(installed.code).toBe(0);
  expect(d.up).toBe(true);
  expect(d.setupCode).toHaveLength(8);
});
afterAll(async () => {
  await browser.close();
  await d.stop();
  await seed.stop();
  fake.stop();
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
  expect((await skoop(h, "get", "--imdb", MOVIE.imdb_id, "--yes")).code).toBe(0);
  // Downloaded and indexed for playback: until then the card says so instead
  // of "in library", and the player shows progress rather than a <video>.
  const indexed = await until(async () => {
    const files = await d.api<{ indexed: boolean }[]>(`/api/items/${MOVIE.imdb_id}/files`);
    return files.length > 0 && files.every((f) => f.indexed) ? true : undefined;
  }, 60_000);
  expect(indexed).toBe(true);
  await page.goto(d.url);
  await visible(page.getByRole("link", { name: /^Harbor Lights, 2017, movie, in library/ }));
});

test("search → title → Download adds a job; the card shows it downloading", async () => {
  fake.releases.push(fake.stalled("Northern.Lights.2010.1080p.WEB-DL.x264-GRP"));
  await page.goto(d.url);
  await visible(page.getByRole("button", { name: "Search" }));
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder(/Search your library/).fill("northern");
  await page.getByRole("option", { name: /Northern Lights \(2010\)/ }).click();
  await page.waitForURL(new RegExp(`/title/${TWINS[0]?.imdb_id}$`));

  const added = page.waitForResponse((r) => r.url().endsWith("/api/jobs") && r.request().method() === "POST");
  await page.getByRole("button", { name: /^Download · / }).click();
  expect((await added).ok()).toBe(true);
  await visible(page.getByRole("button", { name: /^Downloading/ }));

  await page.goto(d.url);
  await visible(page.getByRole("link", { name: /^Northern Lights, 2010, movie, downloading/ }));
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
