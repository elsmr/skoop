import { createSocket, type Socket } from "node:dgram";

export type Found = {
  id: string;
  name: string;
  host: string;
  port: number;
  model: string;
  // Speakers and speaker groups answer the same query; only a screen can show a film.
  video: boolean;
  // The status text of the receiver app in front, while one is.
  running?: string;
  ttl: number;
};

const SERVICE = "_googlecast._tcp.local";
const GROUP = "224.0.0.251";
const PORT = 5353;
const TYPE = { A: 1, PTR: 12, TXT: 16, SRV: 33 };

const label = (s: string) => Uint8Array.from([s.length, ...new TextEncoder().encode(s)]);
export const query = (): Uint8Array =>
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
    ...SERVICE.split(".").flatMap((l) => [...label(l)]),
    0,
    0,
    TYPE.PTR,
    0,
    1,
  ]);

type Record_ = { name: string; type: number; ttl: number; data: Uint8Array; at: number };

const text = new TextDecoder();
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

// RFC 1035 §4.1.4 names: labels, or a pointer back into the message.
const readName = (b: Uint8Array, at: number, hops = 0): [name: string, next: number] | undefined => {
  const n = b[at];
  if (n === undefined || hops > 16) return undefined;
  if (n === 0) return ["", at + 1];
  if (n >= 0xc0) {
    const lo = b[at + 1];
    if (lo === undefined) return undefined;
    const target = readName(b, ((n & 0x3f) << 8) | lo, hops + 1);
    return target ? [target[0], at + 2] : undefined;
  }
  const rest = readName(b, at + 1 + n, hops);
  if (!rest) return undefined;
  const me = text.decode(b.subarray(at + 1, at + 1 + n));
  return [rest[0] ? `${me}.${rest[0]}` : me, rest[1]];
};

const readRecords = (b: Uint8Array, at: number, count: number, acc: Record_[] = []): Record_[] => {
  if (count === 0) return acc;
  const name = readName(b, at);
  if (!name || name[1] + 10 > b.length) return acc;
  const [n, p] = name;
  const dv = view(b);
  const type = dv.getUint16(p);
  const ttl = dv.getUint32(p + 4);
  const len = dv.getUint16(p + 8);
  const start = p + 10;
  if (start + len > b.length) return acc;
  return readRecords(b, start + len, count - 1, [
    ...acc,
    { name: n, type, ttl, data: b.subarray(start, start + len), at: start },
  ]);
};

const readTxt = (data: Uint8Array, at = 0): Record<string, string> => {
  const n = data[at];
  if (n === undefined) return {};
  const kv = text.decode(data.subarray(at + 1, at + 1 + n));
  const eq = kv.indexOf("=");
  const rest = readTxt(data, at + 1 + n);
  return eq > 0 ? { [kv.slice(0, eq)]: kv.slice(eq + 1), ...rest } : rest;
};

// One response names an instance (PTR), where it listens (SRV → A) and what
// it is (TXT). Anything short of all four is not a device we can use.
export const parseResponse = (b: Uint8Array): Found[] => {
  if (b.length < 12) return [];
  const dv = view(b);
  if ((dv.getUint16(2) & 0x8000) === 0) return [];
  const counts = [dv.getUint16(4), dv.getUint16(6), dv.getUint16(8), dv.getUint16(10)];
  const afterQuestions = Array.from({ length: counts[0] ?? 0 }).reduce<number>((at) => {
    const n = readName(b, at);
    return n ? n[1] + 4 : b.length;
  }, 12);
  const records = readRecords(b, afterQuestions, (counts[1] ?? 0) + (counts[2] ?? 0) + (counts[3] ?? 0));
  const instances = records
    .filter((r) => r.type === TYPE.PTR && r.name === SERVICE)
    .flatMap((r) => {
      const n = readName(b, r.at);
      return n ? [{ instance: n[0], ttl: r.ttl }] : [];
    });
  return instances.flatMap(({ instance, ttl }) => {
    const srv = records.find((r) => r.type === TYPE.SRV && r.name === instance);
    const txt = records.find((r) => r.type === TYPE.TXT && r.name === instance);
    if (!srv || !txt || srv.data.length < 7) return [];
    const port = view(srv.data).getUint16(4);
    const target = readName(b, srv.at + 6);
    const a = target && records.find((r) => r.type === TYPE.A && r.name === target[0] && r.data.length === 4);
    const t = readTxt(txt.data);
    if (!a || !t.id) return [];
    return [
      {
        id: t.id,
        name: t.fn ?? instance,
        host: Array.from(a.data).join("."),
        port,
        model: t.md ?? "",
        video: (Number(t.ca ?? 0) & 1) === 1,
        ...(t.st === "1" && t.rs ? { running: t.rs } : {}),
        ttl,
      },
    ];
  });
};

export type Discovery = { ask: () => void; close: () => void };

// Joins the mDNS group and reports every device seen, with its TTL, on each
// response; the caller decides when one is stale. `ask` sends a query;
// devices also announce themselves unasked, which this hears too.
export const discover = (onFound: (d: Found) => void, onError: (e: Error) => void): Discovery => {
  const socket: Socket = createSocket({ type: "udp4", reuseAddr: true });
  const ask = () => socket.send(query(), PORT, GROUP, (e) => e && onError(e));
  socket.on("message", (msg: Buffer) => parseResponse(msg).forEach(onFound));
  socket.on("error", onError);
  socket.bind(PORT, () => {
    const joined = (() => {
      try {
        socket.addMembership(GROUP);
        return true;
      } catch (e) {
        onError(e instanceof Error ? e : new Error(String(e)));
        return false;
      }
    })();
    if (joined) ask();
  });
  return { ask, close: () => socket.close() };
};
