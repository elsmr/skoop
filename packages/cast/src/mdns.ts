import { createSocket, type Socket } from "node:dgram";
import { networkInterfaces } from "node:os";
import { fromSafe } from "@skoop/std/result";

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
const fqdn = (n: string) => Uint8Array.from([...n.split(".").flatMap((l) => [...label(l)]), 0]);
const u16 = (n: number) => [n >> 8, n & 0xff];
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
export const query = (service = SERVICE): Uint8Array =>
  Uint8Array.from([0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, ...fqdn(service), ...u16(TYPE.PTR), 0, 1]);

// What this daemon says about itself when asked (RFC 6763). Uncompressed;
// a resolver has to accept that and the whole answer still fits one packet.
export type Advert = {
  // e.g. "_skoop._tcp.local"
  service: string;
  // The instance label, e.g. the machine's hostname.
  instance: string;
  port: number;
  txt: Record<string, string>;
  // IPv4 addresses to answer with, read at reply time so an interface that came up later is in.
  addresses: () => string[];
};

// Cache-flush bit on the class: what we say replaces what a resolver had (RFC 6762 §10.2).
const FLUSH = 0x8001;
const record = (n: string, type: number, ttl: number, data: number[]) => [
  ...fqdn(n),
  ...u16(type),
  ...u16(FLUSH),
  ...u32(ttl),
  ...u16(data.length),
  ...data,
];
export const answer = (a: Advert, ttl = 120): Uint8Array => {
  const instance = `${a.instance}.${a.service}`;
  const host = `${a.instance}.local`;
  const txt = Object.entries(a.txt).flatMap(([k, v]) => [...label(`${k}=${v}`)]);
  const as = a.addresses().map((ip) => record(host, TYPE.A, ttl, ip.split(".").map(Number)));
  const records = [
    record(a.service, TYPE.PTR, ttl, [...fqdn(instance)]),
    record(instance, TYPE.SRV, ttl, [...u16(0), ...u16(0), ...u16(a.port), ...fqdn(host)]),
    record(instance, TYPE.TXT, ttl, txt.length ? txt : [0]),
    ...as,
  ];
  return Uint8Array.from([0, 0, 0x84, 0, 0, 0, ...u16(records.length), 0, 0, 0, 0, ...records.flat()]);
};

// Whether a packet is a query that asks for this advert: the service's
// browse name, or the instance or host by name (a resolver's follow-up).
export const asksFor = (b: Uint8Array, a: Advert): boolean => {
  if (b.length < 12) return false;
  const dv = view(b);
  if ((dv.getUint16(2) & 0x8000) !== 0) return false;
  const mine = new Set([a.service, `${a.instance}.${a.service}`, `${a.instance}.local`].map((s) => s.toLowerCase()));
  const questions = Array.from({ length: dv.getUint16(4) }).reduce<{ at: number; hit: boolean }>(
    ({ at, hit }) => {
      const n = readName(b, at);
      return n ? { at: n[1] + 4, hit: hit || mine.has(n[0].toLowerCase()) } : { at: b.length, hit };
    },
    { at: 12, hit: false },
  );
  return questions.hit;
};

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

// An instance of a DNS-SD service, as one response describes it.
export type Service = {
  // e.g. "nas-1a2b3c._skoop._tcp.local"
  instance: string;
  // The SRV target, e.g. "nas-1a2b3c.local".
  host: string;
  address: string;
  port: number;
  txt: Record<string, string>;
  ttl: number;
};

// One response names an instance (PTR), where it listens (SRV → A) and what
// it is (TXT). Anything short of all four is not an instance we can use.
export const parseServices = (b: Uint8Array, service: string): Service[] => {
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
    .filter((r) => r.type === TYPE.PTR && r.name.toLowerCase() === service.toLowerCase())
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
    if (!target || !a) return [];
    return [{ instance, host: target[0], address: Array.from(a.data).join("."), port, txt: readTxt(txt.data), ttl }];
  });
};

const castDevice = ({ instance, address, port, txt: t, ttl }: Service): Found[] =>
  t.id
    ? [
        {
          id: t.id,
          name: t.fn ?? instance,
          host: address,
          port,
          model: t.md ?? "",
          video: (Number(t.ca ?? 0) & 1) === 1,
          ...(t.st === "1" && t.rs ? { running: t.rs } : {}),
          ttl,
        },
      ]
    : [];

export const parseResponse = (b: Uint8Array): Found[] => parseServices(b, SERVICE).flatMap(castDevice);

export type Discovery = { ask: () => void; close: () => void };

const asError = (e: unknown): Error => (e instanceof Error ? e : new Error(String(e)));

const lanInterfaces = (): string[] =>
  Object.values(networkInterfaces())
    .flatMap((addrs) => addrs ?? [])
    .filter((a) => a.family === "IPv4" && !a.internal)
    .map((a) => a.address);

// The mDNS group on every interface, with a socket for each: left to itself
// the system picks one, perhaps a virtual one, and pointing one socket at each
// in turn races with its sends. `addresses` is read at each send, as they come
// and go. An error only when none took it: a VPN's often cannot.
export const multicast = (
  onMessage: (b: Uint8Array) => void,
  onError: (e: Error) => void,
  addresses = lanInterfaces,
  port = PORT,
) => {
  const open = (address: string) =>
    new Promise<Socket | Error>((resolve) => {
      const socket = createSocket({ type: "udp4", reuseAddr: true });
      socket.on("message", onMessage);
      socket.on("error", resolve);
      // Bun on Windows sends from the wrong interface unless the socket is bound to the one it is for.
      // Elsewhere a socket bound to an address hears nothing sent to the group.
      socket.bind(port, process.platform === "win32" ? address : undefined, () => {
        try {
          socket.setMulticastInterface(address);
          socket.addMembership(GROUP, address);
          socket.off("error", resolve);
          socket.on("error", onError);
          resolve(socket);
        } catch (e) {
          socket.close();
          resolve(asError(e));
        }
      });
    });
  const sockets = new Map<string, Promise<Socket | Error>>();
  const live = { closed: false, sending: Promise.resolve() };
  const drop = async (address: string) => {
    const opened = sockets.get(address);
    sockets.delete(address);
    // A send on a socket closed under it never calls back.
    await live.sending;
    const socket = await opened;
    if (socket && !(socket instanceof Error)) socket.close();
  };
  const sendFrom = async (address: string, b: Uint8Array): Promise<Error | undefined> => {
    const opened = sockets.get(address) ?? open(address);
    sockets.set(address, opened);
    const socket = await opened;
    const failed =
      socket instanceof Error
        ? socket
        : await new Promise<Error | undefined>((done) => {
            try {
              socket.send(b, port, GROUP, (e) => done(e ?? undefined));
            } catch (e) {
              done(asError(e));
            }
          });
    // Opened anew next time, and only the one that failed.
    if (failed && sockets.get(address) === opened) void fromSafe(drop(address));
    return failed;
  };
  return {
    send: (b: Uint8Array, to = addresses()) => {
      if (live.closed) return;
      const now = addresses();
      [...sockets.keys()].filter((a) => !now.includes(a)).forEach((a) => void fromSafe(drop(a)));
      const sent = Promise.all(to.map((a) => sendFrom(a, b))).then((results) => {
        if (!results.includes(undefined)) onError(results[0] ?? new Error("no network interface to send on"));
      });
      live.sending = live.sending.then(() => sent);
    },
    close: () => {
      live.closed = true;
      void fromSafe(live.sending).map(() => [...sockets.keys()].forEach((a) => void fromSafe(drop(a))));
    },
  };
};

// On Linux each socket hears what comes in on any interface, so one question
// arrives once per socket.
const SAME_QUESTION_MS = 100;
const ANNOUNCE_MS = 60_000;

// Reports every instance of `service` seen, with its TTL, on each response;
// the caller decides when one is stale. `ask` sends a query; instances also
// announce themselves unasked, which this hears too. With an `advert` it also
// answers for this daemon: announced at the start, on every query for it, and
// withdrawn (TTL 0) on close.
export const browse = (
  service: string,
  onFound: (s: Service) => void,
  onError: (e: Error) => void,
  advert?: Advert,
): Discovery => {
  const last = { answered: -Infinity };
  const group = multicast((msg) => {
    parseServices(msg, service).forEach(onFound);
    if (!advert || !asksFor(msg, advert) || performance.now() - last.answered < SAME_QUESTION_MS) return;
    last.answered = performance.now();
    announce();
  }, onError);
  // Asked on every interface, but told only on those it gives addresses of: a
  // VPN's or a container bridge's is not the home network.
  const announce = (ttl?: number) => {
    const home = advert?.addresses() ?? [];
    if (advert && home.length > 0) group.send(answer(advert, ttl), home);
  };
  const ask = () => group.send(query(service));
  ask();
  // RFC 6762 §8.3: announce at least twice, a second apart.
  if (advert) {
    announce();
    setTimeout(announce, 1000).unref();
  }
  // An interface that came up since is joined by a send, and an idle daemon has no other.
  const again = advert && setInterval(announce, ANNOUNCE_MS);
  again?.unref();
  return {
    ask,
    close: () => {
      clearInterval(again);
      announce(0);
      group.close();
    },
  };
};

// Cast devices on the network.
export const discover = (onFound: (d: Found) => void, onError: (e: Error) => void, advert?: Advert): Discovery =>
  browse(SERVICE, (s) => castDevice(s).forEach(onFound), onError, advert);
