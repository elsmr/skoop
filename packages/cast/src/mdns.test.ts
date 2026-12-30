import { expect, test } from "bun:test";
import { answer, asksFor, multicast, parseResponse, parseServices, query } from "./mdns";

// A Google TV Streamer answering the PTR query: PTR, TXT, SRV and A records, with name compression.
const STREAMER =
  "AACEAAAAAAEAAAADC19nb29nbGVjYXN0BF90Y3AFbG9jYWwAAAwAAQAAAHgANjNHb29nbGUtVFYtU3RyZWFtZXItMDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWbADMAuABCAAQAAEZQAyiNpZD0wMTIzNDU2Nzg5YWJjZGVmMDEyMzQ1Njc4OWFiY2RlZiNjZD0wMDExMjIzMzQ0NTU2Njc3ODg5OUFBQkJDQ0RERUVGRhNybT0wMDExMjIzMzQ0NTU2Njc3BXZlPTA1FW1kPUdvb2dsZSBUViBTdHJlYW1lchJpYz0vc2V0dXAvaWNvbi5wbmcMZm49R29vZ2xlIFRWCWNhPTAwMDAwMQRzdD0wD2JzPTAwMTEyMjMzNDQ1NQRuZj0xCWN0PTAwMDAwMANycz3ALgAhgAEAAAB4AC0AAAAAH0kkMDEyMzQ1NjctODlhYi1jZGVmLTAxMjMtNDU2Nzg5YWJjZGVmwB3BTAABgAEAAAB4AATAqAGT";

test("parses a Google TV announcement", () => {
  expect(parseResponse(Uint8Array.from(Buffer.from(STREAMER, "base64")))).toEqual([
    {
      id: "0123456789abcdef0123456789abcdef",
      name: "Google TV",
      host: "192.168.1.147",
      port: 8009,
      model: "Google TV Streamer",
      video: true,
      ttl: 120,
    },
  ]);
});

// The same box with Skoop in front: st=1, rs=skoop.
const BUSY =
  "AACEAAAAAAEAAAADC19nb29nbGVjYXN0BF90Y3AFbG9jYWwAAAwAAQAAAHgANjNHb29nbGUtVFYtU3RyZWFtZXItMDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWbADMAuABCAAQAAEZQAzyNpZD0wMTIzNDU2Nzg5YWJjZGVmMDEyMzQ1Njc4OWFiY2RlZiNjZD0wMDExMjIzMzQ0NTU2Njc3ODg5OUFBQkJDQ0RERUVGRhNybT0wMDExMjIzMzQ0NTU2Njc3BXZlPTA1FW1kPUdvb2dsZSBUViBTdHJlYW1lchJpYz0vc2V0dXAvaWNvbi5wbmcMZm49R29vZ2xlIFRWCWNhPTAwMDAwMQRzdD0xD2JzPTAwMTEyMjMzNDQ1NQRuZj0xCWN0PTAwMDAwMAhycz1za29vcMAuACGAAQAAAHgALQAAAAAfSSQwMTIzNDU2Ny04OWFiLWNkZWYtMDEyMy00NTY3ODlhYmNkZWbAHcFRAAGAAQAAAHgABMCoAZM=";

test("names the app in front", () => {
  expect(parseResponse(Uint8Array.from(Buffer.from(BUSY, "base64")))).toMatchObject([
    { id: "0123456789abcdef0123456789abcdef", host: "192.168.1.147", running: "skoop" },
  ]);
  expect(parseResponse(Uint8Array.from(Buffer.from(STREAMER, "base64")))[0]).not.toHaveProperty("running");
});

test("ignores queries and junk", () => {
  expect(parseResponse(query())).toEqual([]);
  expect(parseResponse(Uint8Array.from([1, 2, 3]))).toEqual([]);
  expect(parseResponse(Uint8Array.from(Buffer.from(STREAMER, "base64")).subarray(0, 100))).toEqual([]);
});

const ADVERT = {
  service: "_skoop._tcp.local",
  instance: "nas",
  port: 7788,
  txt: { url: "https://skoop.example" },
  addresses: () => ["192.168.1.10"],
};

test("answers its own browse and resolve questions, nobody else's", () => {
  const q = (n: string, type: number) =>
    Uint8Array.from([
      0,
      0,
      0,
      0,
      0,
      1,
      0,
      0,
      0,
      0,
      0,
      0,
      ...n.split(".").flatMap((l) => [l.length, ...Buffer.from(l)]),
      0,
      0,
      type,
      0,
      1,
    ]);
  expect(asksFor(q("_skoop._tcp.local", 12), ADVERT)).toBe(true);
  expect(asksFor(q("nas._skoop._tcp.local", 33), ADVERT)).toBe(true);
  expect(asksFor(q("NAS.local", 1), ADVERT)).toBe(true);
  expect(asksFor(query(), ADVERT)).toBe(false);
  expect(asksFor(answer(ADVERT), ADVERT)).toBe(false);
});

test("the answer decodes as a PTR, SRV, TXT and A for the instance", () => {
  const b = answer(ADVERT);
  const dv = new DataView(b.buffer);
  expect(dv.getUint16(2)).toBe(0x8400);
  expect(dv.getUint16(6)).toBe(4);
  expect(Buffer.from(b).toString("latin1")).toContain("url=https://skoop.example");
  expect(b.subarray(b.length - 4)).toEqual(Uint8Array.from([192, 168, 1, 10]));
  expect(new DataView(answer(ADVERT, 0).buffer).getUint32(12 + "_skoop._tcp.local".length + 2 + 4)).toBe(0);
});

test("reads an advert back as an instance of its service, and not of another", () => {
  expect(parseServices(answer(ADVERT), "_skoop._tcp.local")).toEqual([
    {
      instance: "nas._skoop._tcp.local",
      host: "nas.local",
      address: "192.168.1.10",
      port: 7788,
      txt: { url: "https://skoop.example" },
      ttl: 120,
    },
  ]);
  expect(parseServices(answer(ADVERT), "_googlecast._tcp.local")).toEqual([]);
  expect(parseResponse(answer(ADVERT))).toEqual([]);
});

const freePort = () => 20_000 + Math.floor(Math.random() * 20_000);
const hello = new TextEncoder().encode("hello");

test("an interface that cannot send is an error only when no other can", async () => {
  const notOurs = "203.0.113.1";
  const outcome = (addresses: string[], to = addresses) =>
    new Promise<string>((resolve) => {
      const group = multicast(
        (b) => {
          group.close();
          resolve(`heard ${new TextDecoder().decode(b)}`);
        },
        () => {
          group.close();
          resolve("error");
        },
        () => addresses,
        freePort(),
      );
      group.send(hello, to);
    });
  expect(await outcome([notOurs, "127.0.0.1"], [notOurs])).toBe("error");
  expect(await outcome([notOurs, "127.0.0.1"])).toBe("heard hello");
  expect(await outcome([notOurs])).toBe("error");
  expect(await outcome([])).toBe("error");
});

test("an interface that went away and came back is heard again", async () => {
  const state = { up: true, heard: () => {} };
  const group = multicast(
    () => state.heard(),
    () => {},
    () => (state.up ? ["127.0.0.1"] : []),
    freePort(),
  );
  const hears = () =>
    new Promise<void>((resolve) => {
      state.heard = resolve;
      group.send(hello);
    });
  await hears();
  state.up = false;
  group.send(hello);
  state.up = true;
  await hears();
  group.close();
});
