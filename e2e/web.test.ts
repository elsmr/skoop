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

beforeAll(async () => {
  expect(installed.code).toBe(0);
  expect(d.up).toBe(true);
  fake.releases.push(await seed.seed("Harbor.Lights.2017.1080p.WEB-DL.x264-GRP"));
  expect((await skoop(h, "get", "--imdb", MOVIE.imdb_id, "--yes")).code).toBe(0);
  const done = await until(async () => {
    const s = await d.api<{ jobs: { state: string }[] }>("/api/status");
    return s.jobs.some((j) => j.state === "done") || undefined;
  });
  expect(done).toBe(true);
});
afterAll(async () => {
  await browser.close();
  await d.stop();
  await seed.stop();
  fake.stop();
});

test("library wall shows the imported title", async () => {
  await page.goto(d.url);
  await visible(page.getByRole("link", { name: /^Harbor Lights, 2017, movie, in library/ }));
});

test("search → title → Download adds a job; the card shows it downloading", async () => {
  fake.releases.push(fake.stalled("Northern.Lights.2010.1080p.WEB-DL.x264-GRP"));
  await page.goto(d.url);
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

test("player mounts and streams the file", async () => {
  const media = page.waitForResponse((r) => r.url().includes(`/media/${MOVIE.imdb_id}/movie/`) && r.ok());
  await page.goto(`${d.url}/title/${MOVIE.imdb_id}/play/movie`);
  await page.locator("video").waitFor({ state: "attached", timeout: 10_000 });
  expect((await media).ok()).toBe(true);
});
