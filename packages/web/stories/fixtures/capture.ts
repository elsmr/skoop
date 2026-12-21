import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { chromium } from "playwright";

// Records what the daemon of a running `bun run dev:stack` answers for the
// seeded library (AGENTS.md has the table), so the stories render real
// payloads with no daemon: api.json plus the art it points at.
//   bun packages/web/stories/fixtures/capture.ts http://localhost:5173 && bunx oxfmt packages/web/stories/fixtures
const base = process.argv[2] ?? "http://localhost:5173";
const ids = Array.from({ length: 13 }, (_, i) => `tt${String(i + 1).padStart(7, "0")}`);
const paths = [
  "/api/status",
  "/api/library?limit=500&offset=0",
  "/api/watch",
  "/api/me/prefs",
  "/api/cast",
  "/api/settings/playback",
  "/api/settings/library",
  "/api/search?q=northern&limit=500&offset=0",
  "/api/search?q=bramble&limit=500&offset=0",
  ...ids.flatMap((id) => [`/api/items/${id}`, `/api/items/${id}/play`, `/api/items/${id}/files`]),
];

const browser = await chromium.launch();
const page = await browser.newPage();
await page.goto(base);
await page.getByLabel("Name").fill("dev");
await page.getByLabel("Password").fill("dev-password");
await page.getByRole("button", { name: "Sign in" }).click();
await page.waitForURL(`${base}/`);

const answers = await page.evaluate(
  (ps) =>
    Promise.all(
      ps.map(async (p) => {
        const res = await fetch(p);
        return [p, res.ok ? await res.json() : undefined] as const;
      }),
    ),
  paths,
);
// Art is served without an extension; the static server needs one to type it.
const art = new Set<string>();
const routes = Object.fromEntries(
  answers.flatMap(([p, body]) =>
    body === undefined
      ? []
      : [
          [
            p,
            JSON.parse(JSON.stringify(body), (_, v: unknown) => {
              if (typeof v !== "string" || !v.startsWith("/images/")) return v;
              art.add(v);
              return `${v}.avif`;
            }),
          ],
        ],
  ),
);
const out = import.meta.dir;
await writeFile(join(out, "api.json"), `${JSON.stringify({ capturedAt: new Date().toISOString(), routes })}\n`);
await Promise.all(
  [...art].map(async (p) => {
    const bytes = await page.evaluate(async (u) => [...new Uint8Array(await (await fetch(u)).arrayBuffer())], p);
    const file = join(out, `${p}.avif`);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, new Uint8Array(bytes));
  }),
);
console.log(`${Object.keys(routes).length} routes, ${art.size} images → ${out}`);
await browser.close();
