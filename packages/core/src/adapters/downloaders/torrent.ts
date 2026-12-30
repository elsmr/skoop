// A .torrent somebody else serves, read here only for its info hash: the SHA-1 of its `info`
// dictionary exactly as written, so the bytes are cut out rather than decoded and encoded again.
import { attemptAsync, err, errAsync, fail, ok, type RA } from "@skoop/std/result";
import { request, statusOf } from "../http";

// A season pack with small pieces is a few MB; nothing real comes near this.
export const MAX_BYTES = 20 * 1024 * 1024;

const [D, E, I, L] = ["d", "e", "i", "l"].map((c) => c.charCodeAt(0));

// The bencoded string at `at`: `4:info`.
const stringAt = (b: Buffer, at: number): { text: Buffer; end: number } | undefined => {
  const digits = /^(\d{1,9}):/.exec(b.toString("latin1", at, at + 10))?.[1];
  if (digits === undefined) return undefined;
  const from = at + digits.length + 1;
  const end = from + Number(digits);
  return end <= b.length ? { text: b.subarray(from, end), end } : undefined;
};

// Where the value at `start` ends. A loop, not recursion: how deep it nests is up to whoever made it.
const endOf = (b: Buffer, start: number): number | undefined => {
  let at = start;
  let depth = 0;
  do {
    const c = b[at];
    if (c === D || c === L) {
      depth++;
      at++;
    } else if (c === E && depth > 0) {
      depth--;
      at++;
    } else {
      const end = c === I ? /^i-?\d{1,20}e/.exec(b.toString("latin1", at, at + 23))?.[0].length : undefined;
      const next = end === undefined ? stringAt(b, at)?.end : at + end;
      if (next === undefined) return undefined;
      at = next;
    }
  } while (depth > 0);
  return at;
};

// The value of `key` in the dictionary `b` starts with.
const valueOf = (b: Buffer, key: string): Buffer | undefined => {
  if (b[0] !== D) return undefined;
  let at = 1;
  while (at < b.length) {
    const k = stringAt(b, at);
    const end = k && endOf(b, k.end);
    if (!k || end === undefined) return undefined;
    if (k.text.toString("latin1") === key) return b.subarray(k.end, end);
    at = end;
  }
  return undefined;
};

export const infoHashOf = (torrent: Buffer): string | undefined => {
  const info = valueOf(torrent, "info");
  // A BitTorrent v2-only torrent has no `pieces`, and neither client takes it by this hash.
  return info && valueOf(info, "pieces") ? new Bun.CryptoHasher("sha1").update(info).digest("hex") : undefined;
};

// The body, or undefined once it is over MAX_BYTES, whatever length it announced.
const capped = async (res: Response): Promise<Buffer<ArrayBuffer> | undefined> => {
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body ?? new ReadableStream<Uint8Array>()) {
    size += chunk.byteLength;
    if (size > MAX_BYTES) return undefined;
    parts.push(chunk);
  }
  return Buffer.concat(parts);
};

export const fetchTorrent = (scope: string, url: string): RA<{ bytes: Buffer<ArrayBuffer>; infoHash: string }> => {
  const host = URL.canParse(url) ? new URL(url).host : undefined;
  if (host === undefined) return errAsync(fail(scope, "the .torrent link is not a web address"));
  // Worded here, not passed on: such a link carries the passkey, and Bun names it in some errors.
  const unfetched = (why: string) => fail(scope, `could not get the .torrent from ${host}: ${why}`);
  return request(scope, url, { timeoutMs: 20_000, retries: 2 })
    .mapErr((f) => {
      const status = statusOf(f);
      return unfetched(status === undefined ? "no answer" : `HTTP ${status}`);
    })
    .andThen((res) => attemptAsync(scope, capped(res)).mapErr(() => unfetched("the answer broke off")))
    .andThen((bytes) => {
      if (!bytes) return err(unfetched(`over ${MAX_BYTES / 1024 / 1024} MB`));
      const infoHash = infoHashOf(bytes);
      return infoHash ? ok({ bytes, infoHash }) : err(fail(scope, `what ${host} gave is not a torrent file`));
    });
};
