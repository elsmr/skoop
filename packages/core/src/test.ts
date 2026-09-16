import { expect } from "bun:test";
import { Err, Ok, type Result } from "neverthrow";

// `unknown` is what bun-types hands us via `.not` / `.rejects`; otherwise only Results may call these.
type OkMatcher<T> = unknown extends T
  ? (expected?: unknown) => void
  : T extends Result<infer U, unknown>
    ? (expected?: U) => void
    : never;
type ErrMatcher<T> = unknown extends T
  ? (expected?: unknown) => void
  : T extends Result<unknown, infer E>
    ? (expected?: E) => void
    : never;

declare module "bun:test" {
  interface Matchers<T> {
    toBeOk: OkMatcher<T>;
    toBeErr: ErrMatcher<T>;
  }
}

// For setup steps whose value feeds the rest of the test; assertions use toBeOk/toBeErr.
export const unwrap = <T, E>(r: Result<T, E>): T =>
  r.match(
    (v) => v,
    (e) => expect.unreachable(`expected Ok, got Err ${Bun.inspect(e)}`),
  );

const isResult = (x: unknown): x is Result<unknown, unknown> => x instanceof Ok || x instanceof Err;

// `.not.toBeOk(x)` can't say whether it means Err or a different Ok; under isNot, pass:true reports as a failure.
const refuseNot = { pass: true, message: () => ".not is ambiguous for Results; use toBeErr() or toBeOk(other)" };

expect.extend({
  toBeOk(r: unknown, ...args: unknown[]) {
    if (this.isNot) return refuseNot;
    if (!isResult(r)) return { pass: false, message: () => `expected a Result, got ${this.utils.printReceived(r)}` };
    if (r.isErr()) return { pass: false, message: () => `expected Ok, got Err ${this.utils.printReceived(r.error)}` };
    const pass = args.length === 0 || this.equals(r.value, args[0]);
    return {
      pass,
      message: () => `expected Ok(${this.utils.printExpected(args[0])}), got Ok(${this.utils.printReceived(r.value)})`,
    };
  },
  toBeErr(r: unknown, ...args: unknown[]) {
    if (this.isNot) return refuseNot;
    if (!isResult(r)) return { pass: false, message: () => `expected a Result, got ${this.utils.printReceived(r)}` };
    if (r.isOk()) return { pass: false, message: () => `expected Err, got Ok ${this.utils.printReceived(r.value)}` };
    const pass = args.length === 0 || this.equals(r.error, args[0]);
    return {
      pass,
      message: () =>
        `expected Err(${this.utils.printExpected(args[0])}), got Err(${this.utils.printReceived(r.error)})`,
    };
  },
});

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
