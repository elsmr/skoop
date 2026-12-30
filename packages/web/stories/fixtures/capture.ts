import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { chromium } from "playwright";

// Records what the daemon of a running `bun run dev:stack` answers for the
// seeded library (AGENTS.md has the table), so the stories render real
// payloads with no daemon: api.json plus the art it points at.
//   bun packages/web/stories/fixtures/capture.ts http://localhost:5173 && bunx oxfmt packages/web/stories/fixtures
const base = process.argv[2] ?? "http://localhost:5173";
const ids = Array.from({ length: 14 }, (_, i) => `tt${String(i + 1).padStart(7, "0")}`);
const paths = [
  "/api/status",
  "/api/library?limit=500&offset=0",
  "/api/watch",
  "/api/me/prefs",
  "/api/cast",
  "/api/settings/playback",
  "/api/settings/library",
  "/api/settings",
  "/api/settings/clients",
  "/api/settings/quality",
  "/api/settings/trackers",
  "/api/library/organize",
  "/api/indexers",
  "/api/health",
  "/api/health?remote",
  "/api/users",
  "/api/me",
  "/api/me/provider",
  "/api/me/devices",
  "/api/me/apps",
  "/api/items/tt0000007/candidates",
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
// The stack's throwaway home, under a name a person would give it.
const instance = answers.find(([p]) => p === "/api/health")?.[1]?.instance;
const home = typeof instance?.configFile === "string" ? dirname(instance.configFile) : undefined;
const named = (v: string) => (home === undefined ? v : v.replaceAll(home, "/srv/skoop"));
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
              if (typeof v !== "string") return v;
              if (!v.startsWith("/images/")) return named(v);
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
