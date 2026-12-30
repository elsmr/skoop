// A .torrent somebody else serves, read here only for its info hash: the SHA-1 of its `info`
// dictionary exactly as written, so the bytes are cut out rather than decoded and encoded again.
import type { Release } from "@skoop/contract";
import { attemptAsync, err, errAsync, fail, ok, okAsync, type RA } from "@skoop/std/result";
import { request } from "../http";

// A season pack with small pieces is a few MB; nothing real comes near this.
export const MAX_BYTES = 20 * 1024 * 1024;

// Real ones nest four or five levels. rqbit's own parser recurses, and takes the whole process
// down with it on thousands.
const MAX_DEPTH = 100;

const code = (c: string) => c.charCodeAt(0);
const D = code("d");
const E = code("e");
const I = code("i");
const L = code("l");
const COLON = code(":");
const ZERO = code("0");

// The bencoded string at `at`, `4:info`: where its text starts and ends.
const stringAt = (b: Buffer, at: number): { from: number; end: number } | undefined => {
  let length = 0;
  let i = at;
  for (; i < at + 10 && b[i] !== COLON; i++) {
    const digit = (b[i] ?? 0) - ZERO;
    if (digit < 0 || digit > 9) return undefined;
    length = length * 10 + digit;
  }
  const end = i + 1 + length;
  return i > at && b[i] === COLON && end <= b.length ? { from: i + 1, end } : undefined;
};

// Where the value at `start` ends.
const endOf = (b: Buffer, start: number): number | undefined => {
  let at = start;
  let depth = 0;
  do {
    const c = b[at];
    if (c === D || c === L) {
      if (++depth > MAX_DEPTH) return undefined;
      at++;
    } else if (c === E && depth > 0) {
      depth--;
      at++;
    } else if (c === I) {
      const from = at;
      do at++;
      while (b[at] !== E && at < b.length && at - from < 22);
      if (b[at] !== E || at - from < 2) return undefined;
      at++;
    } else {
      const text = stringAt(b, at);
      if (!text) return undefined;
      at = text.end;
    }
  } while (depth > 0);
  return at;
};

// The value of `key` in the dictionary `b` is, which has to be whole: a client reads all of it.
const valueOf = (b: Buffer, key: string): Buffer | undefined => {
  if (b[0] !== D || endOf(b, 0) === undefined) return undefined;
  let at = 1;
  while (b[at] !== E) {
    const k = stringAt(b, at);
    const end = k && endOf(b, k.end);
    if (!k || end === undefined) return undefined;
    if (b.toString("latin1", k.from, k.end) === key) return b.subarray(k.end, end);
    at = end;
  }
  return undefined;
};

const PIECE_LENGTH = /^i[1-9]\d{0,9}e$/;

export const infoHashOf = (torrent: Buffer): string | undefined => {
  const info = valueOf(torrent, "info");
  // A BitTorrent v2-only torrent has no `pieces`, and neither client takes it by this hash.
  if (!info || !valueOf(info, "pieces")) return undefined;
  // rqbit divides by the piece length unchecked, which on a zero ends the process.
  if (!PIECE_LENGTH.test(valueOf(info, "piece length")?.toString("latin1", 0, 13) ?? "")) return undefined;
  return new Bun.CryptoHasher("sha1").update(info).digest("hex");
};

// The body, or undefined once it is over MAX_BYTES, whatever length it announced.
const capped = async (res: Response): Promise<Buffer<ArrayBuffer> | undefined> => {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) return undefined;
    parts.push(chunk);
  }
  return Buffer.concat(parts);
};

const hashIn = (magnet: string) => /urn:btih:([0-9a-z]{32,40})/i.exec(magnet)?.[1]?.toLowerCase();

// One torrent's identity across daemon restarts: rqbit's per-session ids are
// not stable, the release's info hash is.
export const keyOf = (r: Release): string | undefined => (r.infoHash || hashIn(r.magnet ?? ""))?.toLowerCase();

// A magnet may write its hash in base32: the same 20 bytes, which a .torrent and qBittorrent give in hex.
const BASE32 = "abcdefghijklmnopqrstuvwxyz234567";
export const hexOf = (key: string): string | undefined =>
  /^[0-9a-f]{40}$/.test(key)
    ? key
    : /^[a-z2-7]{32}$/.test(key)
      ? [...key.matchAll(/./g)]
          .reduce((n, [c]) => n * 32n + BigInt(BASE32.indexOf(c)), 0n)
          .toString(16)
          .padStart(40, "0")
      : undefined;

// What a .torrent link leads to: the file, or the magnet it redirects to, as Jackett and Prowlarr
// do for a site that has only those.
export type Fetched = { infoHash: string; source: Buffer<ArrayBuffer> | string };

// Within 20 s in all, however many hops and tries: the CLI waits 30 for the daemon.
export const fetchTorrent = (scope: string, link: string, hops = 5, until = Date.now() + 20_000): RA<Fetched> => {
  if (/^magnet:/i.test(link)) {
    const infoHash = hashIn(link);
    return infoHash ? okAsync({ infoHash, source: link }) : errAsync(fail(scope, "the magnet names no info hash"));
  }
  if (!/^https?:\/\//i.test(link) || !URL.canParse(link))
    return errAsync(fail(scope, "the .torrent link is not a web address"));
  const { host } = new URL(link);
  // Worded here, not passed on: such a link carries the passkey, and Bun names it in some errors.
  const unfetched = (why: string) => fail(scope, `could not get the .torrent from ${host}: ${why}`);
  return request(scope, link, {
    timeoutMs: Math.max(1, (until - Date.now()) / 2),
    retries: 2,
    redirect: "manual",
    anyStatus: true,
  })
    .mapErr(() => unfetched("no answer"))
    .andThen((res): RA<Fetched> => {
      const to = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && to !== null)
        return hops > 0 && URL.canParse(to, link)
          ? fetchTorrent(scope, /^magnet:/i.test(to) ? to : new URL(to, link).href, hops - 1, until)
          : errAsync(unfetched("it redirects without end"));
      if (!res.ok) return errAsync(unfetched(`HTTP ${res.status}`));
      return attemptAsync(scope, capped(res))
        .mapErr(() => unfetched("the answer broke off"))
        .andThen((source) => {
          if (!source) return err(unfetched(`over ${MAX_BYTES / 1024 / 1024} MB`));
          const infoHash = infoHashOf(source);
          return infoHash ? ok({ source, infoHash }) : err(fail(scope, `what ${host} gave is not a torrent file`));
        });
    });
};
