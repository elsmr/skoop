// Result matchers and `unwrap` live with Result in @skoop/std; this adds core fixtures.
import { sep } from "node:path";
export { unwrap } from "@skoop/std/test";
export { type FakeOidc, fakeOidc, type LogoutTwist, type Person, serveFakeOidc, type Twist } from "./fakeoidc";

// Expected paths in tests are written POSIX; this makes a native one comparable.
export const posix = (path: string) => path.replaceAll(sep, "/");

// Windows only: another program has the file open, and lets nobody else rename or delete it (nor
// read it, unless `read`), for `ms` from when this resolves. The answer lets go of it.
export const hold = async (path: string, ms: number, { read = false } = {}): Promise<() => Promise<unknown>> => {
  const share = read ? "Read" : "None";
  const script = `$f = [IO.File]::Open('${path.replaceAll("'", "''")}', 'Open', 'Read', '${share}'); 'held'; Start-Sleep -Milliseconds ${ms}; $f.Close()`;
  const proc = Bun.spawn(["powershell", "-NoProfile", "-Command", script], { stdout: "pipe" });
  await proc.stdout.getReader().read();
  return () => (proc.kill(), proc.exited);
};

type Bencodable = number | string | Uint8Array | Bencodable[] | { [k: string]: Bencodable };
export const bencode = (x: Bencodable): Uint8Array => {
  if (typeof x === "number") return Buffer.from(`i${x}e`);
  if (x instanceof Uint8Array) return Buffer.concat([Buffer.from(`${x.length}:`), x]);
  if (typeof x === "string") return bencode(Buffer.from(x));
  if (Array.isArray(x)) return Buffer.concat([Buffer.from("l"), ...x.map(bencode), Buffer.from("e")]);
  const parts = Object.keys(x)
    .toSorted()
    .flatMap((k) => [bencode(k), bencode(x[k] ?? 0)]);
  return Buffer.concat([Buffer.from("d"), ...parts, Buffer.from("e")]);
};
const sha1 = (b: Uint8Array) => new Uint8Array(new Bun.CryptoHasher("sha1").update(b).digest());
export const PIECE = 256 * 1024;

// A .torrent for seeding from a local RqbitSession without a tracker (peer
// hints go in the magnet): one file `name` holding `content`, or a directory
// `name` of `content`'s files. Each file but the last is followed by a BEP 47
// pad file up to the next piece boundary, so no piece spans two files and a
// file missing from the seeder leaves the others whole.
export const torrentFor = (
  name: string,
  content: Uint8Array | { path: string; data: Uint8Array }[],
  announce?: string,
  { private: priv = false } = {},
) => {
  const parts =
    content instanceof Uint8Array
      ? []
      : content.flatMap(({ path, data }, i) => {
          const file = { length: data.length, path: path.split("/") };
          const pad = i < content.length - 1 ? (PIECE - (data.length % PIECE)) % PIECE : 0;
          const padding = { attr: "p", length: pad, path: [".pad", `${pad}`] };
          return pad
            ? [
                { file, data },
                { file: padding, data: new Uint8Array(pad) },
              ]
            : [{ file, data }];
        });
  const data = content instanceof Uint8Array ? content : Buffer.concat(parts.map((p) => p.data));
  const pieces = Array.from({ length: Math.ceil(data.length / PIECE) }, (_, i) =>
    sha1(data.subarray(i * PIECE, (i + 1) * PIECE)),
  );
  const layout: Record<string, Bencodable> =
    content instanceof Uint8Array ? { length: data.length } : { files: parts.map((p) => p.file) };
  const info = {
    name,
    ...layout,
    "piece length": PIECE,
    pieces: Buffer.concat(pieces),
    ...(priv ? { private: 1 } : {}),
  };
  return {
    bytes: bencode(announce ? { announce, info } : { info }),
    infoHash: Buffer.from(sha1(bencode(info))).toString("hex"),
    // Each of `content`'s files' place in the metainfo, pad files counted: rqbit's file index.
    indexes: content instanceof Uint8Array ? [0] : parts.flatMap((p, i) => ("attr" in p.file ? [] : [i])),
  };
};
