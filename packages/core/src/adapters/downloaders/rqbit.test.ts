import { afterAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { RqbitSession, TorrentDetails } from "@skoop/rqbit";
import { PIECE, posix, torrentFor } from "../../test";

const rqbit = await import("@skoop/rqbit").then((m) => m.RqbitSession).catch(() => undefined);

if (!rqbit) test.skip("the rqbit addon is not built for this host (bun run build:rqbit)", () => {});
else {
  // Port 0: the OS picks a free one, which the session then reports.
  const addrOf = (s: RqbitSession) => `127.0.0.1:${s.listenPort}`;
  // Random, not zeros: rqbit preallocates missing files with zeros, which would pass a zero piece's check.
  const random = (n: number) => {
    const b = new Uint8Array(n);
    for (let i = 0; i < n; i += 65_536) crypto.getRandomValues(b.subarray(i, i + 65_536));
    return b;
  };
  // A seeder of `data` speaking just enough BitTorrent to control what an rqbit seeder
  // cannot: it answers one request every `blockMs`, in order, never answers one for a
  // piece in `sitsOn`, drops a cancelled request, and sends keep-alives while idle. With
  // `reqq` it says, in its extended handshake, how many requests it queues. With `unasked`
  // it never unchokes and sends piece 0's first chunk instead of keep-alives. Only the first
  // peer to connect is served, not one that learnt of it by PEX.
  type Request = { index: number; begin: number; length: number };
  const fakePeer = (
    infoHash: string,
    data: Uint8Array,
    o: { blockMs: number; sitsOn?: number[]; reqq?: number; unasked?: boolean },
  ) => {
    const pieces = Math.ceil(data.length / PIECE);
    const seen = { connections: 0, requested: 0, cancelled: 0, mostQueued: 0 };
    const frame = (id: number, ...body: Uint8Array[]) => {
      const payload = Buffer.concat([Uint8Array.of(id), ...body]);
      const head = Buffer.alloc(4);
      head.writeUInt32BE(payload.length);
      return Buffer.concat([head, payload]);
    };
    type Conn = { buf: Buffer; out: Buffer; shaken: boolean; queue: Request[]; timer?: Timer };
    const send = (s: Bun.Socket<Conn>, bytes: Buffer) => {
      s.data.out = Buffer.concat([s.data.out, bytes]);
      s.data.out = s.data.out.subarray(Math.max(0, s.write(s.data.out)));
    };
    const tick = (s: Bun.Socket<Conn>) => {
      const r = s.data.queue.shift() ?? (o.unasked ? { index: 0, begin: 0, length: 16_384 } : undefined);
      if (!r) return send(s, Buffer.alloc(4));
      const at = Buffer.alloc(8);
      at.writeUInt32BE(r.index);
      at.writeUInt32BE(r.begin, 4);
      const start = r.index * PIECE + r.begin;
      send(s, frame(7, at, data.subarray(start, start + r.length)));
    };
    const server = Bun.listen<Conn>({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        open: (s) => {
          s.data = { buf: Buffer.alloc(0), out: Buffer.alloc(0), shaken: false, queue: [] };
          if (seen.connections++ > 0) s.end();
        },
        drain: (s) => send(s, Buffer.alloc(0)),
        close: (s) => clearInterval(s.data.timer),
        data: (s, chunk) => {
          const c = s.data;
          c.buf = Buffer.concat([c.buf, chunk]);
          if (!c.shaken) {
            if (c.buf.length < 68) return;
            c.buf = c.buf.subarray(68);
            c.shaken = true;
            const bits = Buffer.alloc(Math.ceil(pieces / 8));
            for (let i = 0; i < pieces; i++) bits[i >> 3] = (bits[i >> 3] ?? 0) | (0x80 >> (i & 7));
            send(
              s,
              Buffer.concat([
                Uint8Array.of(19),
                Buffer.from("BitTorrent protocol"),
                // Byte 5's 0x10 is BEP 10, the extended protocol.
                Uint8Array.of(0, 0, 0, 0, 0, o.reqq ? 0x10 : 0, 0, 0),
                Buffer.from(infoHash, "hex"),
                random(20),
                o.reqq ? frame(20, Uint8Array.of(0), Buffer.from(`d1:mde4:reqqi${o.reqq}ee`)) : Buffer.alloc(0),
                frame(5, bits),
                o.unasked ? Buffer.alloc(0) : frame(1),
              ]),
            );
            c.timer = setInterval(() => tick(s), o.blockMs);
          }
          while (c.buf.length >= 4 && c.buf.length >= 4 + c.buf.readUInt32BE(0)) {
            const len = c.buf.readUInt32BE(0);
            const id = c.buf[4];
            const r = len === 13 && {
              index: c.buf.readUInt32BE(5),
              begin: c.buf.readUInt32BE(9),
              length: c.buf.readUInt32BE(13),
            };
            c.buf = c.buf.subarray(4 + len);
            if (r && id === 6) {
              seen.requested++;
              if (!o.sitsOn?.includes(r.index)) c.queue.push(r);
              seen.mostQueued = Math.max(seen.mostQueued, c.queue.length);
            }
            if (r && id === 8) {
              seen.cancelled++;
              c.queue = c.queue.filter((q) => q.index !== r.index || q.begin !== r.begin);
            }
          }
        },
      },
    });
    return { at: `127.0.0.1:${server.port}`, seen, stop: () => server.stop(true) };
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
  const seeder = await rqbit.create(seedDir, { disableDht: true, enableUpnp: false, listenPort: 0 });
  const seedAt = addrOf(seeder);
  await seeder.waitUntilInitialized(await seeder.addTorrentBuffer(Buffer.from(bytes), { overwrite: true }));

  const leechDir = await mkdtemp(join(tmpdir(), "skoop-leech-"));
  const leecher = await rqbit.create(leechDir, { disableDht: true, enableUpnp: false, listenPort: 0 });

  afterAll(() => Promise.all([seeder.stop(), leecher.stop()]));

  test("getTorrentDetails: a download from a partial seeder has its files complete and the missing one at 0, the seeder as peer, the announce URL as tracker", async () => {
    const id = await leecher.addTorrentBuffer(Buffer.from(bytes), {
      overwrite: true,
      initialPeers: [seedAt],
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
    expect(details?.peers).toEqual([{ addr: seedAt, fetchedBytes: expect.any(Number) }]);
    expect(details?.peers[0]?.fetchedBytes).toBeGreaterThanOrEqual(PIECE + 1_000 + 2 * PIECE + 5);
    expect(details?.trackers).toEqual([announce]);
    expect(await leecher.getTorrentDetails(id + 1_000)).toBeNull();
  }, 10_000);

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
      listenPort: 0,
      trackers: [sessionTracker],
    });
    const peer = { initialPeers: [seedAt], overwrite: true };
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
    const throttled = await rqbit.create(dir, { disableDht: true, enableUpnp: false, listenPort: 0 });
    throttled.updateLimits(undefined, 60_000);
    await throttled.waitUntilInitialized(await throttled.addTorrentBuffer(Buffer.from(t.bytes), { overwrite: true }));
    const peer = { initialPeers: [addrOf(throttled)], overwrite: true };
    const fetched = async (session: RqbitSession, id: number) =>
      (await session.getTorrentStats(id))?.downloadedBytes ?? 0;
    const leech = async () => {
      const session = await rqbit.create(await mkdtemp(join(tmpdir(), "skoop-leech-")), {
        disableDht: true,
        enableUpnp: false,
        listenPort: 0,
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
    const slow = await rqbit.create(dir, { disableDht: true, enableUpnp: false, listenPort: 0 });
    slow.updateLimits(undefined, 60_000);
    await slow.waitUntilInitialized(await slow.addTorrentBuffer(Buffer.from(t.bytes), { overwrite: true }));
    const session = await rqbit.create(await mkdtemp(join(tmpdir(), "skoop-leech-")), {
      disableDht: true,
      enableUpnp: false,
      listenPort: 0,
    });
    const id = await session.addTorrentBuffer(Buffer.from(t.bytes), {
      initialPeers: [addrOf(slow)],
      overwrite: true,
    });
    await session.waitUntilInitialized(id);
    const file = await session.openFile(id, 0);
    await file.read(0, 1_000);
    const headAt = Date.now();
    await file.read(data.length - 1_000, 1_000);
    const tailAfter = Date.now() - headAt;
    await Promise.all([session.stop(), slow.stop()]);

    expect(tailAfter).toBeLessThan(25_000);
  }, 90_000);

  test("a peer without a piece never takes it over from the slow peer sending it: the head of a file from a 30 kB/s seeder arrives in one piece's time", async () => {
    const small = { path: "small.bin", data: random(8 * PIECE - 1_000) };
    const big = { path: "big.bin", data: random(16 * PIECE) };
    const pack = [small, big];
    const t = torrentFor("pack", pack);
    const holding = async (f: typeof small, uploadBps?: number) => {
      const dir = await mkdtemp(join(tmpdir(), "skoop-part-"));
      await mkdir(join(dir, "pack"));
      await writeFile(join(dir, "pack", f.path), f.data);
      const s = await rqbit.create(dir, { disableDht: true, enableUpnp: false, listenPort: 0 });
      if (uploadBps) s.updateLimits(undefined, uploadBps);
      const id = await s.addTorrentBuffer(Buffer.from(t.bytes), {
        overwrite: true,
        onlyFiles: [t.indexes[pack.indexOf(f)] ?? -1],
      });
      await s.waitUntilInitialized(id);
      return { s, at: addrOf(s) };
    };
    const fast = await holding(small);
    const slow = await holding(big, 30_000);
    const session = await rqbit.create(await mkdtemp(join(tmpdir(), "skoop-leech-")), {
      disableDht: true,
      enableUpnp: false,
      listenPort: 0,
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

    expect(headAfter).toBeLessThan(25_000);
  }, 90_000);

  test("a peer that disconnects while sending a piece leaves it to the others: the head of a stream arrives from the remaining 60 kB/s seeder within seconds", async () => {
    const data = random(16 * PIECE);
    const t = torrentFor("dying.bin", data);
    const seeding = async (content: Uint8Array, uploadBps: number) => {
      const dir = await mkdtemp(join(tmpdir(), "skoop-seed-"));
      await writeFile(join(dir, "dying.bin"), content);
      const s = await rqbit.create(dir, { disableDht: true, enableUpnp: false, listenPort: 0 });
      s.updateLimits(undefined, uploadBps);
      await s.waitUntilInitialized(await s.addTorrentBuffer(Buffer.from(t.bytes), { overwrite: true }));
      return { s, at: addrOf(s) };
    };
    const headOnly = new Uint8Array(data.length);
    headOnly.set(data.subarray(0, PIECE));
    const dying = await seeding(headOnly, 20_000);
    const remaining = await seeding(data, 60_000);
    const session = await rqbit.create(await mkdtemp(join(tmpdir(), "skoop-leech-")), {
      disableDht: true,
      enableUpnp: false,
      listenPort: 0,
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

    expect(headAfter).toBeLessThan(25_000);
  }, 90_000);

  test("a peer whose piece was stolen and its requests cancelled is asked for more: the piece only it has arrives within seconds", async () => {
    const data = random(3 * PIECE);
    const t = torrentFor("stolen.bin", data);
    const slow = fakePeer(t.infoHash, data, { blockMs: 50, sitsOn: [0] });
    const dir = await mkdtemp(join(tmpdir(), "skoop-seed-"));
    const firstTwo = new Uint8Array(data.length);
    firstTwo.set(data.subarray(0, 2 * PIECE));
    await writeFile(join(dir, "stolen.bin"), firstTwo);
    const fast = await rqbit.create(dir, { disableDht: true, enableUpnp: false, listenPort: 0 });
    fast.updateLimits(undefined, 200_000);
    await fast.waitUntilInitialized(await fast.addTorrentBuffer(Buffer.from(t.bytes), { overwrite: true }));
    const session = await rqbit.create(await mkdtemp(join(tmpdir(), "skoop-leech-")), {
      disableDht: true,
      enableUpnp: false,
      listenPort: 0,
    });
    const id = await session.addTorrentBuffer(Buffer.from(t.bytes), { initialPeers: [slow.at], overwrite: true });
    const deadline = Date.now() + 10_000;
    while (slow.seen.requested === 0 && Date.now() < deadline) await Bun.sleep(50);
    session.addPeer(id, addrOf(fast));
    const addedAt = Date.now();
    const finished = async (): Promise<number> => {
      if ((await session.getTorrentStats(id))?.finished || Date.now() - addedAt > 40_000) return Date.now() - addedAt;
      await Bun.sleep(100);
      return finished();
    };
    const after = await finished();
    await Promise.all([session.stop(), fast.stop()]);
    slow.stop();

    expect(slow.seen.cancelled).toBeGreaterThan(0);
    expect(after).toBeLessThan(25_000);
  }, 60_000);

  test("a peer is never sent more requests than the reqq its extended handshake gives, however fast it serves", async () => {
    const data = random(8 * PIECE);
    const t = torrentFor("reqq.bin", data);
    const peer = fakePeer(t.infoHash, data, { blockMs: 2, reqq: 8 });
    const session = await rqbit.create(await mkdtemp(join(tmpdir(), "skoop-leech-")), {
      disableDht: true,
      enableUpnp: false,
      listenPort: 0,
    });
    const id = await session.addTorrentBuffer(Buffer.from(t.bytes), { initialPeers: [peer.at], overwrite: true });
    const deadline = Date.now() + 20_000;
    while (!(await session.getTorrentStats(id))?.finished && Date.now() < deadline) await Bun.sleep(100);
    const finished = (await session.getTorrentStats(id))?.finished;
    await session.stop();
    peer.stop();

    expect(finished).toBe(true);
    expect(peer.seen.mostQueued).toBeLessThanOrEqual(8);
  }, 30_000);

  test("a chunk no request asked for adds nothing to the peer's fetched bytes", async () => {
    const data = random(2 * PIECE);
    const t = torrentFor("unasked.bin", data);
    const peer = fakePeer(t.infoHash, data, { blockMs: 50, unasked: true });
    const session = await rqbit.create(await mkdtemp(join(tmpdir(), "skoop-leech-")), {
      disableDht: true,
      enableUpnp: false,
      listenPort: 0,
    });
    const id = await session.addTorrentBuffer(Buffer.from(t.bytes), { initialPeers: [peer.at], overwrite: true });
    const fetched = async () =>
      (await session.getTorrentDetails(id))?.peers.find((p) => p.addr === peer.at)?.fetchedBytes;
    const deadline = Date.now() + 10_000;
    while ((await fetched()) === undefined && Date.now() < deadline) await Bun.sleep(100);
    await Bun.sleep(1_000);
    const after = await fetched();
    await session.stop();
    peer.stop();

    expect(after).toBe(0);
  }, 30_000);

  test("a background reader's pieces come after a foreground reader's: a read far into a file arrives before one at its start", async () => {
    const data = random(16 * PIECE);
    const t = torrentFor("background.bin", data);
    const dir = await mkdtemp(join(tmpdir(), "skoop-seed-"));
    await writeFile(join(dir, "background.bin"), data);
    const seed = await rqbit.create(dir, { disableDht: true, enableUpnp: false, listenPort: 0 });
    seed.updateLimits(undefined, 200_000);
    await seed.waitUntilInitialized(await seed.addTorrentBuffer(Buffer.from(t.bytes), { overwrite: true }));
    const session = await rqbit.create(await mkdtemp(join(tmpdir(), "skoop-leech-")), {
      disableDht: true,
      enableUpnp: false,
      listenPort: 0,
    });
    const id = await session.addTorrentBuffer(Buffer.from(t.bytes), { overwrite: true });
    await session.waitUntilInitialized(id);
    const background = await session.openFile(id, 0, { background: true });
    const foreground = await session.openFile(id, 0);
    const order: string[] = [];
    const reads = [
      background.read(0, 1_000).then(() => order.push("background")),
      foreground.read(8 * PIECE, 6 * PIECE).then(() => order.push("foreground")),
    ];
    session.addPeer(id, addrOf(seed));
    await Promise.all(reads);
    await Promise.all([session.stop(), seed.stop()]);

    expect(order).toEqual(["foreground", "background"]);
  }, 60_000);

  test("a piece a reader waits on is taken from the slow peer sending it by a faster one within a few of its own piece times", async () => {
    const data = random(32 * PIECE);
    const t = torrentFor("overdue.bin", data);
    const slow = fakePeer(t.infoHash, data, { blockMs: 3_000 });
    const dir = await mkdtemp(join(tmpdir(), "skoop-seed-"));
    await writeFile(join(dir, "overdue.bin"), data);
    const fast = await rqbit.create(dir, { disableDht: true, enableUpnp: false, listenPort: 0 });
    fast.updateLimits(undefined, 150_000);
    await fast.waitUntilInitialized(await fast.addTorrentBuffer(Buffer.from(t.bytes), { overwrite: true }));
    const session = await rqbit.create(await mkdtemp(join(tmpdir(), "skoop-leech-")), {
      disableDht: true,
      enableUpnp: false,
      listenPort: 0,
    });
    const id = await session.addTorrentBuffer(Buffer.from(t.bytes), { initialPeers: [slow.at], overwrite: true });
    await session.waitUntilInitialized(id);
    const file = await session.openFile(id, 0);
    const head = file.read(0, 1_000);
    const sending = async () =>
      (await session.getTorrentDetails(id))?.peers.some((p) => p.addr === slow.at && p.fetchedBytes > 0);
    const deadline = Date.now() + 10_000;
    while (!(await sending()) && Date.now() < deadline) await Bun.sleep(100);
    session.addPeer(id, addrOf(fast));
    const addedAt = Date.now();
    await head;
    const headAfter = Date.now() - addedAt;
    await Promise.all([session.stop(), fast.stop()]);
    slow.stop();

    expect(headAfter).toBeLessThan(15_000);
  }, 90_000);

  test("a file opened while its torrent still checks the data on disk reads once the check is done; one opened on a torrent removed before its check is done rejects", async () => {
    const dir = await mkdtemp(join(tmpdir(), "skoop-checking-"));
    const big = async (name: string) => {
      const data = random(256 * PIECE);
      await writeFile(join(dir, name), data);
      return { data, t: torrentFor(name, data) };
    };
    const [kept, removed] = await Promise.all([big("kept.bin"), big("removed.bin")]);
    // One check at a time: removed.bin's waits for kept.bin's.
    const session = await rqbit.create(dir, {
      disableDht: true,
      enableUpnp: false,
      listenPort: 0,
      concurrentInitLimit: 1,
    });
    const keptId = await session.addTorrentBuffer(Buffer.from(kept.t.bytes), { overwrite: true });
    const reading = session.openFile(keptId, 0).then((f) => f.read(kept.data.length - 10, 10));
    const removedId = await session.addTorrentBuffer(Buffer.from(removed.t.bytes), { overwrite: true });
    const opening = session.openFile(removedId, 0).then(
      () => "opened",
      (e: Error) => e.message,
    );
    const early = await Promise.race([opening, Bun.sleep(20).then(() => "waiting")]);
    await session.deleteTorrent(removedId, false);
    const outcome = await opening;
    const tail = await reading;
    await session.stop();

    expect(tail).toEqual(Buffer.from(kept.data.subarray(kept.data.length - 10)));
    expect(early).toBe("waiting");
    expect(outcome).toStartWith("open:");
  }, 30_000);
}
