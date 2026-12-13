import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RqbitSession, TorrentDetails } from "@skoop/rqbit";
import { PIECE, posix, torrentFor } from "../../test";

const rqbit = await import("@skoop/rqbit").then((m) => m.RqbitSession).catch(() => undefined);

if (!rqbit) test.skip("the rqbit addon is not built for this host (bun run build:rqbit)", () => {});
else {
  const port = () => 40_000 + Math.floor(Math.random() * 20_000);
  // Random, not zeros: rqbit preallocates missing files with zeros, which would pass a zero piece's check.
  const random = (n: number) => {
    const b = new Uint8Array(n);
    for (let i = 0; i < n; i += 65_536) crypto.getRandomValues(b.subarray(i, i + 65_536));
    return b;
  };
  const files = [
    { path: "one.bin", data: random(PIECE + 1_000) },
    { path: "extras/two.bin", data: random(100_000) },
    { path: "three.bin", data: random(2 * PIECE + 5) },
  ];
  const announce = "http://127.0.0.1:9/announce";
  const { bytes } = torrentFor("pack", files, announce);

  // The seeder has every file but two.bin.
  const seedDir = await mkdtemp(join(tmpdir(), "skoop-seed-"));
  await mkdir(join(seedDir, "pack"));
  for (const f of [files[0], files[2]]) if (f) await writeFile(join(seedDir, "pack", f.path), f.data);
  const seedPort = port();
  const seeder = await rqbit.create(seedDir, { disableDht: true, enableUpnp: false, listenPort: seedPort });
  await seeder.waitUntilInitialized(await seeder.addTorrentBuffer(Buffer.from(bytes), { overwrite: true }));

  const leechDir = await mkdtemp(join(tmpdir(), "skoop-leech-"));
  const leecher = await rqbit.create(leechDir, { disableDht: true, enableUpnp: false, listenPort: port() });

  afterAll(() => Promise.all([seeder.stop(), leecher.stop()]));

  test("getTorrentDetails: a download from a partial seeder has its files complete and the missing one at 0, the seeder as peer, the announce URL as tracker", async () => {
    const id = await leecher.addTorrentBuffer(Buffer.from(bytes), {
      overwrite: true,
      initialPeers: [`127.0.0.1:${seedPort}`],
    });
    const deadline = Date.now() + 8_000;
    const present = (d: TorrentDetails | null) =>
      d?.files.filter((f) => f.doneBytes === f.length).map((f) => f.path) ?? [];
    const settled = async (): Promise<TorrentDetails | null> => {
      const d = await leecher.getTorrentDetails(id);
      if (present(d).length === 2 || Date.now() > deadline) return d;
      await Bun.sleep(100);
      return settled();
    };
    const details = await settled();

    expect(details?.files.map((f) => ({ ...f, path: posix(f.path) }))).toEqual(
      files.map((f, i) => ({
        index: 2 * i,
        path: f.path,
        length: f.data.length,
        doneBytes: f.path === "extras/two.bin" ? 0 : f.data.length,
      })),
    );
    expect(details?.peers).toEqual([{ addr: `127.0.0.1:${seedPort}`, fetchedBytes: expect.any(Number) }]);
    expect(details?.peers[0]?.fetchedBytes).toBeGreaterThanOrEqual(PIECE + 1_000 + 2 * PIECE + 5);
    expect(details?.trackers).toEqual([announce]);
    expect(await leecher.getTorrentDetails(id + 1_000)).toBeNull();
  }, 10_000);

  test("peek: a magnet whose metadata does not come in time is given up on", async () => {
    const magnet = `magnet:?xt=urn:btih:${"ab".repeat(20)}&tr=${encodeURIComponent(announce)}`;
    const started = Date.now();
    const outcome = await leecher.peek(magnet, [], 300).then(
      () => "listed",
      (e: unknown) => String(e),
    );
    expect(outcome).toContain("no metadata within 300 ms");
    expect(Date.now() - started).toBeLessThan(2_000);
  });

  test("session trackers: announced to for a public torrent and a magnet once its metadata says public; not for a private torrent, nor a magnet still resolving", async () => {
    // info_hash is 20 raw bytes, percent-encoded only where it must be.
    const hashOf = (url: string) => {
      const raw = /[?&]info_hash=([^&]*)/.exec(url)?.[1] ?? "";
      const octets = [...raw.matchAll(/%([0-9a-f]{2})|./gi)].map((m) =>
        m[1] ? Number.parseInt(m[1], 16) : m[0].charCodeAt(0),
      );
      return Buffer.from(octets).toString("hex");
    };
    const seen = { own: new Set<string>(), session: new Set<string>() };
    const tracker = Bun.serve({
      port: 0,
      fetch: (req) => {
        const which = new URL(req.url).pathname.startsWith("/session") ? "session" : "own";
        seen[which].add(hashOf(req.url));
        return new Response("d8:intervali1800e5:peers0:e");
      },
    });
    const own = `http://127.0.0.1:${tracker.port}/own/announce`;
    const sessionTracker = `http://127.0.0.1:${tracker.port}/session/announce`;
    const torrent = async (name: string, priv: boolean) => {
      const data = random(1_000);
      const t = torrentFor(name, data, own, { private: priv });
      await writeFile(join(seedDir, name), data);
      await seeder.waitUntilInitialized(await seeder.addTorrentBuffer(Buffer.from(t.bytes), { overwrite: true }));
      return t;
    };
    const [pub, priv, pubMagnet] = await Promise.all([
      torrent("pub.bin", false),
      torrent("priv.bin", true),
      torrent("pub-magnet.bin", false),
    ]);
    const unresolved = torrentFor("nobody-has-it", random(1_000)).infoHash;
    const dir = await mkdtemp(join(tmpdir(), "skoop-trackers-"));
    const session = await rqbit.create(dir, {
      disableDht: true,
      enableUpnp: false,
      listenPort: port(),
      trackers: [sessionTracker],
    });
    const peer = { initialPeers: [`127.0.0.1:${seedPort}`], overwrite: true };
    await session.addTorrentBuffer(Buffer.from(pub.bytes), peer);
    await session.addTorrentBuffer(Buffer.from(priv.bytes), peer);
    await session.addTorrent(`magnet:?xt=urn:btih:${pubMagnet.infoHash}`, peer);
    void session.addTorrent(`magnet:?xt=urn:btih:${unresolved}&tr=${encodeURIComponent(own)}`).catch(() => undefined);

    const deadline = Date.now() + 8_000;
    const announced = async (): Promise<void> => {
      const done = [priv.infoHash, unresolved].every((h) => seen.own.has(h)) && seen.session.has(pubMagnet.infoHash);
      if (done || Date.now() > deadline) return;
      await Bun.sleep(100);
      return announced();
    };
    await announced();
    await Bun.sleep(1_000);

    expect(seen.own.has(priv.infoHash)).toBe(true);
    expect(seen.own.has(unresolved)).toBe(true);
    expect(seen.session.has(pub.infoHash)).toBe(true);
    expect(seen.session.has(pubMagnet.infoHash)).toBe(true);
    expect(seen.session.has(priv.infoHash)).toBe(false);
    expect(seen.session.has(unresolved)).toBe(false);
    await session.stop();
    await tracker.stop(true);
  }, 15_000);

  test("a throttled seeder serves a new peer at once after a peer with a full request window disconnects", async () => {
    const data = random(12 * PIECE);
    const t = torrentFor("throttled.bin", data);
    const dir = await mkdtemp(join(tmpdir(), "skoop-throttled-"));
    await writeFile(join(dir, "throttled.bin"), data);
    const throttledPort = port();
    const throttled = await rqbit.create(dir, { disableDht: true, enableUpnp: false, listenPort: throttledPort });
    throttled.updateLimits(undefined, 60_000);
    await throttled.waitUntilInitialized(await throttled.addTorrentBuffer(Buffer.from(t.bytes), { overwrite: true }));
    const peer = { initialPeers: [`127.0.0.1:${throttledPort}`], overwrite: true };
    const fetched = async (session: RqbitSession, id: number) =>
      (await session.getTorrentStats(id))?.downloadedBytes ?? 0;
    const leech = async () => {
      const session = await rqbit.create(await mkdtemp(join(tmpdir(), "skoop-leech-")), {
        disableDht: true,
        enableUpnp: false,
        listenPort: port(),
      });
      return { session, id: await session.addTorrentBuffer(Buffer.from(t.bytes), peer) };
    };

    const first = await leech();
    const deadline = Date.now() + 5_000;
    while ((await fetched(first.session, first.id)) === 0 && Date.now() < deadline) await Bun.sleep(100);
    await first.session.stop();
    const second = await leech();
    await Bun.sleep(5_000);
    const got = await fetched(second.session, second.id);
    await Promise.all([second.session.stop(), throttled.stop()]);

    expect(got).toBeGreaterThan(0);
  }, 20_000);

  test("from a 60 kB/s seeder, a read of a file's last piece after its first arrives within seconds, not after the pieces between", async () => {
    const data = random(16 * PIECE);
    const t = torrentFor("slow.bin", data);
    const dir = await mkdtemp(join(tmpdir(), "skoop-slow-"));
    await writeFile(join(dir, "slow.bin"), data);
    const slowPort = port();
    const slow = await rqbit.create(dir, { disableDht: true, enableUpnp: false, listenPort: slowPort });
    slow.updateLimits(undefined, 60_000);
    await slow.waitUntilInitialized(await slow.addTorrentBuffer(Buffer.from(t.bytes), { overwrite: true }));
    const session = await rqbit.create(await mkdtemp(join(tmpdir(), "skoop-leech-")), {
      disableDht: true,
      enableUpnp: false,
      listenPort: port(),
    });
    const id = await session.addTorrentBuffer(Buffer.from(t.bytes), {
      initialPeers: [`127.0.0.1:${slowPort}`],
      overwrite: true,
    });
    await session.waitUntilInitialized(id);
    const file = await session.openFile(id, 0);
    await file.read(0, 1_000);
    const headAt = Date.now();
    await file.read(data.length - 1_000, 1_000);
    const tailAfter = Date.now() - headAt;
    await Promise.all([session.stop(), slow.stop()]);

    expect(tailAfter).toBeLessThan(15_000);
  }, 60_000);

  test("a peer without a piece never takes it over from the slow peer sending it: the head of a file from a 30 kB/s seeder arrives in one piece's time", async () => {
    const small = { path: "small.bin", data: random(8 * PIECE - 1_000) };
    const big = { path: "big.bin", data: random(16 * PIECE) };
    const pack = [small, big];
    const t = torrentFor("pack", pack);
    const holding = async (f: typeof small, uploadBps?: number) => {
      const dir = await mkdtemp(join(tmpdir(), "skoop-part-"));
      await mkdir(join(dir, "pack"));
      await writeFile(join(dir, "pack", f.path), f.data);
      const listenPort = port();
      const s = await rqbit.create(dir, { disableDht: true, enableUpnp: false, listenPort });
      if (uploadBps) s.updateLimits(undefined, uploadBps);
      const id = await s.addTorrentBuffer(Buffer.from(t.bytes), { overwrite: true });
      await s.waitUntilInitialized(id);
      await s.updateOnlyFiles(id, [pack.indexOf(f) * 2]);
      return { s, at: `127.0.0.1:${listenPort}` };
    };
    const fast = await holding(small);
    const slow = await holding(big, 30_000);
    const session = await rqbit.create(await mkdtemp(join(tmpdir(), "skoop-leech-")), {
      disableDht: true,
      enableUpnp: false,
      listenPort: port(),
    });
    const id = await session.addTorrentBuffer(Buffer.from(t.bytes), {
      initialPeers: [fast.at, slow.at],
      overwrite: true,
    });
    await session.waitUntilInitialized(id);
    const file = await session.openFile(id, 2);
    const openedAt = Date.now();
    await file.read(0, 1_000);
    const headAfter = Date.now() - openedAt;
    await Promise.all([session.stop(), fast.s.stop(), slow.s.stop()]);

    expect(headAfter).toBeLessThan(15_000);
  }, 60_000);

  test("a peer that disconnects while sending a piece leaves it to the others: the head of a stream arrives from the remaining 60 kB/s seeder within seconds", async () => {
    const data = random(16 * PIECE);
    const t = torrentFor("dying.bin", data);
    const seeding = async (content: Uint8Array, uploadBps: number) => {
      const dir = await mkdtemp(join(tmpdir(), "skoop-seed-"));
      await writeFile(join(dir, "dying.bin"), content);
      const listenPort = port();
      const s = await rqbit.create(dir, { disableDht: true, enableUpnp: false, listenPort });
      s.updateLimits(undefined, uploadBps);
      await s.waitUntilInitialized(await s.addTorrentBuffer(Buffer.from(t.bytes), { overwrite: true }));
      return { s, at: `127.0.0.1:${listenPort}` };
    };
    const headOnly = new Uint8Array(data.length);
    headOnly.set(data.subarray(0, PIECE));
    const dying = await seeding(headOnly, 20_000);
    const remaining = await seeding(data, 60_000);
    const session = await rqbit.create(await mkdtemp(join(tmpdir(), "skoop-leech-")), {
      disableDht: true,
      enableUpnp: false,
      listenPort: port(),
    });
    const id = await session.addTorrentBuffer(Buffer.from(t.bytes), { initialPeers: [dying.at], overwrite: true });
    await session.waitUntilInitialized(id);
    const file = await session.openFile(id, 0);
    const head = file.read(0, 1_000);
    const sending = async () =>
      (await session.getTorrentDetails(id))?.peers.some((p) => p.addr === dying.at && p.fetchedBytes > 0);
    const deadline = Date.now() + 10_000;
    while (!(await sending()) && Date.now() < deadline) await Bun.sleep(100);
    session.addPeer(id, remaining.at);
    await dying.s.stop();
    const diedAt = Date.now();
    await head;
    const headAfter = Date.now() - diedAt;
    await Promise.all([session.stop(), remaining.s.stop()]);

    expect(headAfter).toBeLessThan(15_000);
  }, 90_000);
}
