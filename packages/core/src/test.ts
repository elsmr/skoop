// Result matchers and `unwrap` live with Result in @skoop/contract; this adds core fixtures.
export { unwrap } from "@skoop/contract/test";

// A single-file .torrent for `data`, for seeding from a local RqbitSession
// without a tracker (peer hints go in the magnet).
type Bencodable = number | string | Uint8Array | { [k: string]: Bencodable };
const bencode = (x: Bencodable): Uint8Array => {
  if (typeof x === "number") return Buffer.from(`i${x}e`);
  if (x instanceof Uint8Array) return Buffer.concat([Buffer.from(`${x.length}:`), x]);
  if (typeof x === "string") return bencode(Buffer.from(x));
  const parts = Object.keys(x)
    .toSorted()
    .flatMap((k) => [bencode(k), bencode(x[k] ?? 0)]);
  return Buffer.concat([Buffer.from("d"), ...parts, Buffer.from("e")]);
};
const sha1 = (b: Uint8Array) => new Uint8Array(new Bun.CryptoHasher("sha1").update(b).digest());
const PIECE = 256 * 1024;
export const torrentFor = (name: string, data: Uint8Array) => {
  const pieces = Array.from({ length: Math.ceil(data.length / PIECE) }, (_, i) =>
    sha1(data.subarray(i * PIECE, (i + 1) * PIECE)),
  );
  const info = { name, length: data.length, "piece length": PIECE, pieces: Buffer.concat(pieces) };
  return { bytes: bencode({ info }), infoHash: Buffer.from(sha1(bencode(info))).toString("hex") };
};
