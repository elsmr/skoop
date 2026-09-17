import { describe, expect, test } from "bun:test";
import { decode, encode, frame, unframe } from "./channel";

const msg = {
  source: "sender-0",
  destination: "receiver-0",
  namespace: "urn:x-cast:com.google.cast.receiver",
  payload: '{"type":"GET_STATUS","requestId":1}',
};

describe("CastMessage", () => {
  test("round-trips", () => {
    expect(decode(encode(msg)).unwrapOr(undefined)).toEqual(msg);
  });

  test("matches the bytes castv2 writes", () => {
    // protocol_version=0, source "a", destination "b", namespace "c", payload_type STRING, payload "{}"
    const bytes = encode({ source: "a", destination: "b", namespace: "c", payload: "{}" });
    expect([...bytes]).toEqual([0x08, 0, 0x12, 1, 0x61, 0x1a, 1, 0x62, 0x22, 1, 0x63, 0x28, 0, 0x32, 2, 0x7b, 0x7d]);
  });

  test("skips fields it does not know", () => {
    const extra = Uint8Array.from([...encode(msg), 0x40, 0x05, 0x4d, 1, 2, 3, 4, 0x51, 1, 2, 3, 4, 5, 6, 7, 8]);
    expect(decode(extra).unwrapOr(undefined)).toEqual(msg);
  });

  test("rejects truncation", () => {
    expect(decode(encode(msg).subarray(0, 20)).isErr()).toBe(true);
  });
});

describe("framing", () => {
  test("splits any chunking back into whole messages", () => {
    const a = frame(encode(msg));
    const b = frame(encode({ ...msg, payload: '{"type":"PONG"}' }));
    const all = Uint8Array.from([...a, ...b]);
    const cut = 7;
    const first = unframe(all.subarray(0, cut));
    expect(first.messages).toHaveLength(0);
    expect(first.rest).toHaveLength(cut);
    const second = unframe(Uint8Array.from([...first.rest, ...all.subarray(cut)]));
    expect(second.messages.map((m) => decode(m).unwrapOr(undefined)?.payload)).toEqual([
      msg.payload,
      '{"type":"PONG"}',
    ]);
    expect(second.rest).toHaveLength(0);
  });
});
