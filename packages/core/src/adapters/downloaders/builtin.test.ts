import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { HookEvent, Torrent } from "@skoop/contract";
import { PIECE, posix, torrentFor, unwrap } from "../../test";
import { engine, peerLook } from "./builtin";
import { keyOf } from "./torrent";

// Without `bun run build:rqbit` (or on too old a glibc) the engine is unavailable, not broken.
const rqbit = await import("@skoop/rqbit").then((m) => m.RqbitSession).catch(() => undefined);

test("peerLook: a peer's rate is its bytes since the last look; looks within a second share it, a stale or first look has none", () => {
  const first = peerLook(undefined, 0, [{ addr: "a", fetchedBytes: 1_000 }]);
  expect([...first.rates]).toEqual([]);
  const second = peerLook(first, 3_000, [
    { addr: "a", fetchedBytes: 181_000 },
    { addr: "b", fetchedBytes: 50 },
  ]);
  expect(Object.fromEntries(second.rates)).toEqual({ a: 60_000 });
  expect(peerLook(second, 3_500, [{ addr: "a", fetchedBytes: 999_999 }])).toBe(second);
  expect(Object.fromEntries(peerLook(second, 5_000, [{ addr: "b", fetchedBytes: 10 }]).rates)).toEqual({ b: 0 });
  expect([...peerLook(second, 60_000, [{ addr: "a", fetchedBytes: 900_000 }]).rates]).toEqual([]);
});

if (!rqbit) test.skip("the rqbit addon is not built for this host (bun run build:rqbit)", () => {});
else {
  // The engine joins no real swarm under test; the seeder is handed over as a magnet peer.
  // The rewrite in adapters/http.ts puts the address asked for in the path; this one takes it out again.
  const upstream = Bun.serve({
    port: 0,
    fetch: (req) => fetch(`http:/${new URL(req.url).pathname}`).catch(() => new Response("", { status: 502 })),
  });
  process.env.SKOOP_E2E_UPSTREAM = `http://127.0.0.1:${upstream.port}`;
  // A port the OS just handed out, for an engine, which takes a number.
  const port = () => {
    const s = Bun.listen({ hostname: "0.0.0.0", port: 0, socket: { data: () => {} } });
    s.stop(true);
    return s.port;
  };
  const seedDir = await mkdtemp(join(tmpdir(), "skoop-seed-"));
  const leechDir = await mkdtemp(join(tmpdir(), "skoop-leech-"));
  const data = new Uint8Array(1_500_000);
  crypto.getRandomValues(data.subarray(0, 65_536));
  for (let i = 65_536; i < data.length; i += 65_536) data.set(data.subarray(0, Math.min(65_536, data.length - i)), i);
  await writeFile(join(seedDir, "blob.bin"), data);
  const { bytes, infoHash } = torrentFor("blob.bin", data);

  const seeder = await rqbit.create(seedDir, { disableDht: true, enableUpnp: false, listenPort: 0 });
  const seedPort = seeder.listenPort;
  await seeder.waitUntilInitialized(await seeder.addTorrentBuffer(Buffer.from(bytes), { overwrite: true }));
  const server = Bun.serve({ port: 0, fetch: () => new Response(Buffer.from(bytes)) });
  // No tracker in the test: hand the seeder over as a magnet peer hint.
  const release = {
    indexer: "test",
    title: "blob",
    magnet: `magnet:?xt=urn:btih:${infoHash}&x.pe=127.0.0.1:${seedPort}`,
    url: `http://127.0.0.1:${server.port}/blob.torrent`,
  };
  const eng = unwrap(await engine({ download_dir: leechDir, listen_port: port() }, leechDir));

  afterAll(async () => {
    await Promise.all([eng.stop(), seeder.stop()]);
    await server.stop(true);
    await upstream.stop(true);
    delete process.env.SKOOP_E2E_UPSTREAM;
  });

  test("keyOf: infoHash, magnet, neither", () => {
    expect(keyOf({ indexer: "x", title: "t", infoHash: "ABC" })).toBe("abc");
    expect(
      keyOf({ indexer: "x", title: "t", magnet: "magnet:?xt=urn:btih:0123456789abcdef0123456789abcdef01234567" }),
    ).toBe("0123456789abcdef0123456789abcdef01234567");
    expect(keyOf({ indexer: "x", title: "t", url: "http://x" })).toBeUndefined();
  });

  test("downloads from a peer, reports files and ratio, fires downloaded then seeded", async () => {
    const events: [string, HookEvent][] = [];
    const unwatch = eng.watch((k, e) => events.push([k, e]), 200);
    const key = unwrap(await eng.add(release, { seedRatio: 0 }));
    expect(key).toBe(infoHash);
    expect(await eng.add(release, { seedRatio: 0 })).toBeOk(infoHash);

    const deadline = Date.now() + 30_000;
    const done = async (): Promise<boolean> => {
      const [t] = unwrap(await eng.list());
      if (t?.downloaded) return true;
      if (Date.now() > deadline) return false;
      await Bun.sleep(200);
      return done();
    };
    expect(await done()).toBe(true);
    const [t] = unwrap(await eng.list());
    expect(t).toMatchObject({
      clientId: infoHash,
      name: "blob.bin",
      files: [{ path: "blob.bin", bytes: data.length, doneBytes: data.length }],
      downloadDir: leechDir,
    });
    expect(t?.progress).toBe(1);
    expect(t?.seeded).toBe(true);
    expect(Buffer.compare(await Bun.file(join(leechDir, "blob.bin")).bytes(), data)).toBe(0);

    await Bun.sleep(500);
    unwatch();
    expect(events).toEqual([
      [infoHash, "downloaded"],
      [infoHash, "seeded"],
    ]);

    expect(await eng.remove(key, true)).toBeOk();
    expect(await eng.list()).toBeOk([]);
    expect(await Bun.file(join(leechDir, "blob.bin")).exists()).toBe(false);
  }, 40_000);

  test("a release with only a .torrent link is fetched, known by the hash in it, and downloads", async () => {
    const added = await eng.add({ indexer: "test", title: "blob", url: release.url }, { seedRatio: 0 });
    expect(added).toBeOk(infoHash);
    const deadline = Date.now() + 30_000;
    // rqbit takes a peer only once it has looked at what is on disk.
    const handed = async (): Promise<boolean> =>
      (await eng.addPeer(infoHash, `127.0.0.1:${seedPort}`)).isOk() ||
      (Date.now() < deadline && (await Bun.sleep(50), handed()));
    expect(await handed()).toBe(true);
    const done = async (): Promise<Torrent | undefined> => {
      const [t] = unwrap(await eng.list());
      return t?.downloaded || Date.now() > deadline ? t : (await Bun.sleep(200), done());
    };
    expect(await done()).toMatchObject({ clientId: infoHash, downloaded: true });

    // The daemon again, the link dead: the file it kept is enough.
    const held = join(leechDir, "torrents", `${infoHash}.torrent`);
    // Windows keeps no such modes.
    if (process.platform !== "win32") expect((await stat(held)).mode & 0o777).toBe(0o600);
    const again = unwrap(await engine({ download_dir: leechDir, listen_port: port() }, leechDir));
    const gone = { indexer: "test", title: "blob", infoHash, url: "http://127.0.0.1:9/blob.torrent" };
    expect(await again.restore(gone, { seedRatio: 0 })).toBeOk(infoHash);
    expect(unwrap(await again.list())[0]?.name).toBe("blob.bin");
    await again.stop();

    expect(await eng.remove(infoHash, true)).toBeOk();
    expect(await Bun.file(held).exists()).toBe(false);
  }, 40_000);

  test("a link that leads to another torrent than it did is not taken for the first", async () => {
    const other = { indexer: "test", title: "other", infoHash: "b".repeat(40), url: release.url };
    const added = await eng.add(other, { seedRatio: 0 });
    expect(added).toBeErr(expect.objectContaining({ message: expect.stringContaining("leads to another torrent") }));
    expect(await eng.list()).toBeOk([]);
  });

  test("restore: a failed add stays listed as queued until a later restore succeeds", async () => {
    const dead = { ...release, magnet: undefined, infoHash, url: "http://127.0.0.1:9/blob.torrent" };
    expect(await eng.restore(dead, { seedRatio: 0 })).toBeErr();
    expect(await eng.list()).toBeOk([
      expect.objectContaining({ clientId: infoHash, downloaded: false, progress: 0, files: [] }),
    ]);
    expect(await eng.restore(release, { seedRatio: 0 })).toBeOk(infoHash);
    const [t] = unwrap(await eng.list());
    expect(t?.name).toBe("blob.bin");
    expect(await eng.remove(infoHash, true)).toBeOk();
    expect(await eng.list()).toBeOk([]);
  }, 40_000);

  test("add: a magnet no peer answers is queued without waiting for its metadata, and can be removed", async () => {
    const hash = "0123456789abcdef0123456789abcdef01234567";
    const silent = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data: () => {} } });
    const stuck = {
      indexer: "test",
      title: "stuck",
      magnet: `magnet:?xt=urn:btih:${hash}&x.pe=127.0.0.1:${silent.port}`,
    };
    const slow = unwrap(await engine({ download_dir: leechDir, listen_port: port() }, leechDir, { graceMs: 200 }));
    const started = Date.now();
    expect(await slow.add(stuck, { seedRatio: 0 })).toBeOk(hash);
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(await slow.add(stuck, { seedRatio: 0 })).toBeOk(hash);
    expect(await slow.list()).toBeOk([
      expect.objectContaining({ clientId: hash, name: "stuck", queued: true, progress: 0, files: [] }),
    ]);
    expect(await slow.remove(hash, true)).toBeOk();
    expect(await slow.list()).toBeOk([]);
    await slow.stop();
    silent.stop(true);
  }, 20_000);

  test("pause: reported on the torrent, undone by resume, refused for a queued entry", async () => {
    expect(await eng.pause(infoHash, true)).toBeErr();
    unwrap(await eng.add(release, { seedRatio: 0 }));
    // rqbit refuses to pause until the torrent has its metadata.
    const paused = async (): Promise<boolean> =>
      (await eng.pause(infoHash, true)).isOk() || (await Bun.sleep(200), paused());
    expect(await paused()).toBe(true);
    expect((await eng.list()).map((ts) => ts[0]?.paused)).toBeOk(true);
    expect(await eng.pause(infoHash, false)).toBeOk();
    expect((await eng.list()).map((ts) => ts[0]?.paused)).toBeOk(false);
    expect(await eng.remove(infoHash, true)).toBeOk();
    expect(await eng.list()).toBeOk([]);
  }, 40_000);

  test("list: a pack's files sit under its folder with the bytes done, a file no peer has at 0; swarm names the seeder and the tracker", async () => {
    const random = (n: number) => {
      const b = new Uint8Array(n);
      for (let i = 0; i < n; i += 65_536) crypto.getRandomValues(b.subarray(i, i + 65_536));
      return b;
    };
    const files = [
      { path: "one.bin", data: random(PIECE + 1_000) },
      { path: "extras/two.bin", data: random(100_000) },
    ];
    const announce = "http://127.0.0.1:9/announce";
    const pack = torrentFor("pack", files, announce);
    await mkdir(join(seedDir, "pack"));
    await writeFile(join(seedDir, "pack", "one.bin"), files[0]?.data ?? new Uint8Array());
    await seeder.waitUntilInitialized(await seeder.addTorrentBuffer(Buffer.from(pack.bytes), { overwrite: true }));
    const magnet = `magnet:?xt=urn:btih:${pack.infoHash}&tr=${encodeURIComponent(announce)}&x.pe=127.0.0.1:${seedPort}`;
    expect(await eng.add({ indexer: "test", title: "pack", magnet }, { seedRatio: 0 })).toBeOk(pack.infoHash);

    const deadline = Date.now() + 20_000;
    const settled = async (): Promise<Torrent | undefined> => {
      const t = unwrap(await eng.list()).find((x) => x.clientId === pack.infoHash);
      if (t?.files.some((f) => f.bytes > 0 && f.doneBytes === f.bytes) || Date.now() > deadline) return t;
      await Bun.sleep(200);
      return settled();
    };
    const t = await settled();

    expect(t?.files.map((f) => ({ ...f, path: posix(f.path) }))).toEqual([
      { path: "pack/one.bin", bytes: PIECE + 1_000, doneBytes: PIECE + 1_000 },
      { path: "pack/extras/two.bin", bytes: 100_000, doneBytes: 0 },
    ]);
    expect(t?.downloaded).toBe(false);
    expect(await eng.swarm(pack.infoHash)).toBeOk({
      peers: [{ addr: `127.0.0.1:${seedPort}`, downloadedBytes: expect.any(Number) }],
      trackers: [{ url: announce }],
    });
    expect(await eng.swarm("0".repeat(40))).toBeErr();
    expect(await eng.remove(pack.infoHash, true)).toBeOk();
  }, 30_000);

  test("swarm: a magnet still waiting for its metadata names its trackers and no peers", async () => {
    const hash = "ab".repeat(20);
    const url = "http://127.0.0.1:9/announce";
    const magnet = `magnet:?xt=urn:btih:${hash}&tr=${encodeURIComponent(url)}`;
    void eng.add({ indexer: "test", title: "waiting", magnet }, { seedRatio: 0 });
    expect(await eng.swarm(hash)).toBeOk({ peers: [], trackers: [{ url }] });
    expect(await eng.remove(hash, true)).toBeOk();
  });

  test("dir: a pack lands in its own folder under the dir it was given, made on add, which the torrent reports", async () => {
    const files = [
      { path: "a.bin", data: new Uint8Array(PIECE).fill(1) },
      { path: "b.bin", data: new Uint8Array(1_000).fill(2) },
    ];
    const pack = torrentFor("elsewhere", files);
    await mkdir(join(seedDir, "elsewhere"));
    await Promise.all(files.map((f) => writeFile(join(seedDir, "elsewhere", f.path), f.data)));
    await seeder.waitUntilInitialized(await seeder.addTorrentBuffer(Buffer.from(pack.bytes), { overwrite: true }));
    const dir = join(await mkdtemp(join(tmpdir(), "skoop-drive-")), ".skoop-downloads");
    const magnet = `magnet:?xt=urn:btih:${pack.infoHash}&x.pe=127.0.0.1:${seedPort}`;
    expect(await eng.add({ indexer: "test", title: "elsewhere", magnet }, { seedRatio: 0, dir })).toBeOk(pack.infoHash);

    const deadline = Date.now() + 20_000;
    const done = async (): Promise<Torrent | undefined> => {
      const t = unwrap(await eng.list()).find((x) => x.clientId === pack.infoHash);
      if (t?.downloaded || Date.now() > deadline) return t;
      await Bun.sleep(200);
      return done();
    };
    expect(await done()).toMatchObject({ downloaded: true, downloadDir: dir });
    expect(await Bun.file(join(dir, "elsewhere", "b.bin")).bytes()).toEqual(files[1]?.data ?? new Uint8Array());
    expect(await Bun.file(join(leechDir, "elsewhere", "b.bin")).exists()).toBe(false);
    expect(await eng.remove(pack.infoHash, true)).toBeOk();
  }, 30_000);

  test("open: a file reads by path while the torrent downloads; a read no peer can serve waits until close", async () => {
    const have = new Uint8Array(3 * PIECE).map((_, i) => i % 251);
    const files = [
      { path: "missing.bin", data: new Uint8Array(PIECE + 1).fill(7) },
      { path: "have.bin", data: have },
    ];
    const pack = torrentFor("reads", files);
    await mkdir(join(seedDir, "reads"));
    await writeFile(join(seedDir, "reads", "have.bin"), have);
    await seeder.waitUntilInitialized(await seeder.addTorrentBuffer(Buffer.from(pack.bytes), { overwrite: true }));
    const magnet = `magnet:?xt=urn:btih:${pack.infoHash}&x.pe=127.0.0.1:${seedPort}`;
    expect(await eng.add({ indexer: "test", title: "reads", magnet }, { seedRatio: 0 })).toBeOk(pack.infoHash);

    const deadline = Date.now() + 20_000;
    const listed = async (): Promise<void> => {
      const t = unwrap(await eng.list()).find((x) => x.clientId === pack.infoHash);
      if ((t?.files.length ?? 0) > 0 || Date.now() > deadline) return;
      await Bun.sleep(100);
      return listed();
    };
    await listed();

    const reader = unwrap(await eng.open(pack.infoHash, join("reads", "have.bin")));
    expect(reader.size).toBe(have.length);
    expect(await reader.read(PIECE + 10, 1_000)).toBeOk(Buffer.from(have.subarray(PIECE + 10, PIECE + 1_010)));
    expect(await reader.read(have.length - 5, 100)).toBeOk(Buffer.from(have.subarray(have.length - 5)));
    await reader.close();

    const missing = unwrap(await eng.open(pack.infoHash, join("reads", "missing.bin")));
    const pending = missing.read(0, 10);
    expect(await Promise.race([pending.then(() => "settled"), Bun.sleep(300).then(() => "waiting")])).toBe("waiting");
    await missing.close();
    expect(await pending).toBeErr();

    expect(await eng.open(pack.infoHash, "reads/nope.bin")).toBeErr();
    expect(await eng.remove(pack.infoHash, true)).toBeOk();
  }, 30_000);
  // A .torrent served over HTTP: the metadata is in at once, and no peer comes with it.
  const served = async (name: string, announce?: string, opts?: { private: boolean }) => {
    const content = new Uint8Array(PIECE + 1_000).map((_, i) => (i * 7) % 256);
    const t = torrentFor(name, content, announce, opts);
    await writeFile(join(seedDir, name), content);
    await seeder.waitUntilInitialized(await seeder.addTorrentBuffer(Buffer.from(t.bytes), { overwrite: true }));
    const host = Bun.serve({ port: 0, fetch: () => new Response(Buffer.from(t.bytes)) });
    const r = { indexer: "test", title: name, infoHash: t.infoHash, url: `http://127.0.0.1:${host.port}/t` };
    expect(await eng.add(r, { seedRatio: 0 })).toBeOk(t.infoHash);
    return { key: t.infoHash, stop: () => host.stop(true) };
  };
  const until = async (ok: () => Promise<boolean>, ms = 10_000): Promise<boolean> => {
    const deadline = Date.now() + ms;
    const poll = async (): Promise<boolean> => {
      if (await ok()) return true;
      if (Date.now() > deadline) return false;
      await Bun.sleep(100);
      return poll();
    };
    return poll();
  };

  test("addPeer: a torrent that came with no peers downloads from one handed over; the same peer again is known", async () => {
    const { key, stop } = await served("handed.bin");
    const seed = `127.0.0.1:${seedPort}`;
    const first: { added?: boolean } = {};
    expect(
      await until(async () => {
        first.added = (await eng.addPeer(key, seed)).unwrapOr(undefined);
        return first.added !== undefined;
      }),
    ).toBe(true);
    expect(first.added).toBe(true);
    expect(await eng.addPeer(key, seed)).toBeOk(false);
    expect(await until(async () => unwrap(await eng.list()).some((t) => t.clientId === key && t.downloaded))).toBe(
      true,
    );
    expect(await eng.addPeer(key, "not an address")).toBeErr();
    expect(await eng.remove(key, true)).toBeOk();
    await stop();
  }, 20_000);

  // A tracker counting the leecher's announces; the seeder announces here too, with nothing left.
  const counting = () => {
    const announces = { count: 0 };
    const tracker = Bun.serve({
      port: 0,
      fetch: (req) => {
        if (!/[?&]left=0(&|$)/.test(req.url)) announces.count += 1;
        return new Response("d8:intervali1800e5:peers0:e");
      },
    });
    return { announces, tracker };
  };

  test("reannounce: the tracker hears from the torrent again well before its interval, and once however often it is asked within a minute", async () => {
    const { announces, tracker } = counting();
    const { key, stop } = await served("announced.bin", `http://127.0.0.1:${tracker.port}/announce`);
    expect(await until(async () => announces.count >= 1)).toBe(true);
    const before = announces.count;
    expect(await until(async () => (await eng.reannounce(key)).isOk())).toBe(true);
    expect(await until(async () => announces.count > before, 5_000)).toBe(true);
    expect(await eng.reannounce(key)).toBeOk();
    expect(await eng.reannounce(key)).toBeOk();
    await Bun.sleep(2_000);
    expect(announces.count).toBe(before + 1);
    expect(await eng.reannounce("0".repeat(40))).toBeErr();
    expect(await eng.remove(key, true)).toBeOk();
    await stop();
    await tracker.stop(true);
  }, 20_000);

  test("reannounce: an automatic one never reaches a private torrent's tracker; one asked for by hand does", async () => {
    const { announces, tracker } = counting();
    const { key, stop } = await served("private.bin", `http://127.0.0.1:${tracker.port}/announce`, { private: true });
    expect(await until(async () => announces.count >= 1)).toBe(true);
    const before = announces.count;
    expect(await eng.reannounce(key, { automatic: true })).toBeOk();
    await Bun.sleep(2_000);
    expect(announces.count).toBe(before);
    expect(await eng.reannounce(key)).toBeOk();
    expect(await until(async () => announces.count > before, 5_000)).toBe(true);
    expect(await eng.remove(key, true)).toBeOk();
    await stop();
    await tracker.stop(true);
  }, 20_000);
}
