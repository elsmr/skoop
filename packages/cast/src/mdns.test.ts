import { expect, test } from "bun:test";
import { parseResponse, query } from "./mdns";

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

// The same box with skoop in front: st=1, rs=skoop.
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
