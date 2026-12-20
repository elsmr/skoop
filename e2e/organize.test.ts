import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { daemon, fakes, home, removeTempDirs, skoop, until, writeUntagged } from "./harness";

type Item = { imdbId: string; title: string; year?: number };
type Proposal = {
  entry: { path: string };
  item?: Item;
  candidates: Item[];
  verified: boolean;
  note?: string;
  moves: { src: string; dst: string }[];
};
type Result = {
  applied: { path: string; moves: { dst: string }[] }[];
  failed: unknown[];
  skipped: { path: string; reason: string }[];
};

const fake = fakes();
const h = await home(fake.url);
const d = await daemon(h);
const OWNER = { name: "owner", password: "correct horse" };

beforeAll(async () => {
  expect(d.up).toBe(true);
  await d.claim(OWNER.name, OWNER.password);
  await d.asUser(OWNER.name, OWNER.password);
});
afterAll(async () => {
  await d.stop();
  await fake.stop();
  removeTempDirs();
});

const summary = (p: Proposal) => ({
  path: p.entry.path,
  verified: p.verified,
  note: p.note,
  item: p.item?.imdbId,
  candidates: p.candidates.map((c) => c.imdbId),
  moves: p.moves,
});

test("organize over the API: plan, pin the ambiguous movie, apply; the library lists both titles", async () => {
  const { movie, series } = await writeUntagged(h, new Uint8Array(4096).fill(0xa5));

  const plan = await d.api<Proposal[]>("/api/library/organize");
  const show = plan.find((p) => p.entry.path === series);
  const film = plan.find((p) => p.entry.path === movie);
  expect(show).toMatchObject({ verified: true, item: { title: "Saltmarsh" } });
  expect(show?.moves).toHaveLength(2);
  expect(film).toMatchObject({ verified: false, note: "no confident match" });
  expect(film?.candidates.map((c) => c.title)).toEqual(["Glass Orchard", "Glass Orchard"]);
  const pick = film?.candidates.find((c) => c.year === 2016);
  expect(pick).toBeDefined();

  const cli = await skoop(h, "library", "organize", "--dry-run", "--json");
  expect(cli.json<Proposal[]>().map(summary)).toEqual(plan.map(summary));

  const listening = new AbortController();
  const events = await fetch(`${d.url}/events`, {
    headers: { authorization: `Bearer ${d.bearer()}` },
    signal: listening.signal,
  });
  const heard = { text: "" };
  void events.body
    ?.pipeTo(new WritableStream({ write: (c) => void (heard.text += new TextDecoder().decode(c)) }))
    .catch(() => undefined);
  const outsider = join(h.dir, "config.toml");
  const apply = () =>
    fetch(`${d.url}/api/library/organize`, {
      method: "POST",
      headers: { authorization: `Bearer ${d.bearer()}`, "content-type": "application/json" },
      body: JSON.stringify({ entries: [{ path: series }, { path: movie, imdbId: pick?.imdbId }, { path: outsider }] }),
    }).then(async (r) => ({ status: r.status, body: await r.json() }));
  const [first, second] = await Promise.all([apply(), apply()]);
  const [done, refused] = first?.status === 200 ? [first, second] : [second, first];
  expect(refused).toMatchObject({ status: 409, body: { error: { message: expect.stringContaining("already") } } });
  expect(done?.status).toBe(200);
  const result: Result = done?.body;
  const progress = await until(async () => {
    const n = heard.text.match(/event: organize\n/g)?.length ?? 0;
    return n >= 2 ? n : undefined;
  }, 5_000);
  listening.abort();
  expect(progress).toBe(2);

  expect(result.failed).toEqual([]);
  expect(result.applied.map((a) => a.path).toSorted()).toEqual([movie, series].toSorted());
  expect(result.skipped).toEqual([{ path: outsider, reason: "not an entry in a library root" }]);
  for (const a of result.applied) for (const m of a.moves) expect(existsSync(m.dst)).toBe(true);

  const library = await d.api<{ rows: { imdbId: string }[] }>("/api/library");
  expect(library.rows.map((r) => r.imdbId).toSorted()).toEqual(
    [pick?.imdbId ?? "", show?.item?.imdbId ?? ""].toSorted(),
  );
});
