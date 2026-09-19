import { err, errAsync, ok, Result, ResultAsync } from "neverthrow";
import { connect, type TLSSocket } from "node:tls";

export type Failure = { scope: "cast"; message: string; cause?: unknown };
export type RA<T> = ResultAsync<T, Failure>;
export const fail = (message: string, cause?: unknown): Failure => ({ scope: "cast", message, cause });

// One CastMessage (cast_channel.proto). Binary payloads exist on the wire
// but nothing skoop speaks uses them, so they are dropped on decode.
export type Message = { source: string; destination: string; namespace: string; payload: string };

export const NS = {
  connection: "urn:x-cast:com.google.cast.tp.connection",
  heartbeat: "urn:x-cast:com.google.cast.tp.heartbeat",
  receiver: "urn:x-cast:com.google.cast.receiver",
  media: "urn:x-cast:com.google.cast.media",
} as const;

export const SENDER = "sender-0";
export const RECEIVER = "receiver-0";

const utf8 = new TextEncoder();
const text = new TextDecoder();

const varint = (n: number): number[] => (n < 0x80 ? [n] : [(n & 0x7f) | 0x80, ...varint(n >>> 7)]);
const lengthDelimited = (field: number, bytes: Uint8Array): number[] => [
  (field << 3) | 2,
  ...varint(bytes.length),
  ...bytes,
];

// Fields 1 and 5 are enums fixed at 0 (CASTV2_1_0, STRING); 2–4 and 6 are the strings.
export const encode = (m: Message): Uint8Array =>
  Uint8Array.from([
    0x08,
    0x00,
    ...lengthDelimited(2, utf8.encode(m.source)),
    ...lengthDelimited(3, utf8.encode(m.destination)),
    ...lengthDelimited(4, utf8.encode(m.namespace)),
    0x28,
    0x00,
    ...lengthDelimited(6, utf8.encode(m.payload)),
  ]);

const readVarint = (b: Uint8Array, at: number): [value: number, next: number] | undefined => {
  const step = (i: number, shift: number, acc: number): [number, number] | undefined => {
    const byte = b[i];
    if (byte === undefined) return undefined;
    const value = acc + (byte & 0x7f) * 2 ** shift;
    return byte & 0x80 ? step(i + 1, shift + 7, value) : [value, i + 1];
  };
  return step(at, 0, 0);
};

export const decode = (b: Uint8Array): Result<Message, Failure> => {
  const walk = (at: number, m: Partial<Message>): Result<Partial<Message>, Failure> => {
    if (at >= b.length) return ok(m);
    const tag = readVarint(b, at);
    if (!tag) return err(fail("truncated tag"));
    const [key, next] = tag;
    const field = key >>> 3;
    const wire = key & 7;
    if (wire === 0) {
      const v = readVarint(b, next);
      return v ? walk(v[1], m) : err(fail("truncated varint"));
    }
    if (wire === 2) {
      const len = readVarint(b, next);
      if (!len) return err(fail("truncated length"));
      const [n, start] = len;
      if (start + n > b.length) return err(fail("truncated field"));
      const bytes = b.subarray(start, start + n);
      const s = () => text.decode(bytes);
      const patch: Partial<Message> =
        field === 2
          ? { source: s() }
          : field === 3
            ? { destination: s() }
            : field === 4
              ? { namespace: s() }
              : field === 6
                ? { payload: s() }
                : {};
      return walk(start + n, { ...m, ...patch });
    }
    if (wire === 1) return walk(next + 8, m);
    if (wire === 5) return walk(next + 4, m);
    return err(fail(`unsupported wire type ${wire}`));
  };
  return walk(0, {}).andThen((m) =>
    m.source !== undefined && m.destination !== undefined && m.namespace !== undefined
      ? ok({ source: m.source, destination: m.destination, namespace: m.namespace, payload: m.payload ?? "" })
      : err(fail("message missing routing fields")),
  );
};

// Frames are a big-endian uint32 length and the message. TCP hands them over
// in any grouping, so whatever does not complete a frame is carried forward.
export const frame = (body: Uint8Array): Uint8Array => {
  const out = new Uint8Array(4 + body.length);
  new DataView(out.buffer).setUint32(0, body.length);
  out.set(body, 4);
  return out;
};

export const unframe = (buffered: Uint8Array): { messages: Uint8Array[]; rest: Uint8Array } => {
  if (buffered.length < 4) return { messages: [], rest: buffered };
  const n = new DataView(buffered.buffer, buffered.byteOffset).getUint32(0);
  if (buffered.length < 4 + n) return { messages: [], rest: buffered };
  const tail = unframe(buffered.subarray(4 + n));
  return { messages: [buffered.subarray(4, 4 + n), ...tail.messages], rest: tail.rest };
};

const concat = (a: Uint8Array, b: Uint8Array): Uint8Array => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
};

export type Inbound = { message: Message; data: Record<string, unknown> };

export type Channel = {
  // This machine's address on the interface that reaches the device: what
  // the device can fetch from.
  localAddress: string;
  send: (destination: string, namespace: string, body: Record<string, unknown>) => void;
  // Stamps a requestId and resolves with the reply that carries it back.
  request: (destination: string, namespace: string, body: Record<string, unknown>) => RA<Record<string, unknown>>;
  onMessage: (fn: (m: Inbound) => void) => () => void;
  onClose: (fn: (reason: string) => void) => void;
  close: () => void;
};

const parseJson = (s: string): Record<string, unknown> | undefined => {
  const r = Result.fromThrowable((): unknown => JSON.parse(s))();
  return r.isOk() && typeof r.value === "object" && r.value !== null && !Array.isArray(r.value)
    ? Object.fromEntries(Object.entries(r.value))
    : undefined;
};

const HEARTBEAT_MS = 5_000;
const TIMEOUT_MS = 10_000;
const REQUEST_MS = 10_000;

// The device's TLS certificate is self-signed by design; the LAN is the trust boundary.
export const open = (host: string, port = 8009): RA<Channel> =>
  ResultAsync.fromPromise(
    new Promise<TLSSocket>((resolve, reject) => {
      const socket = connect({ host, port, rejectUnauthorized: false }, () => resolve(socket));
      socket.once("error", reject);
    }),
    (e) => fail(`cannot reach ${host}:${port}`, e),
  ).map((socket): Channel => {
    const listeners = new Set<(m: Inbound) => void>();
    const closers = new Set<(reason: string) => void>();
    const state: { buffer: Uint8Array; nextId: number; lastSeen: number; closed: boolean } = {
      buffer: new Uint8Array(0),
      nextId: 1,
      lastSeen: Date.now(),
      closed: false,
    };

    const send: Channel["send"] = (destination, namespace, body) => {
      if (state.closed) return;
      socket.write(frame(encode({ source: SENDER, destination, namespace, payload: JSON.stringify(body) })));
    };
    const close = (reason: string) => {
      if (state.closed) return;
      state.closed = true;
      clearInterval(pulse);
      // destroy, not end: a device that vanished never answers the FIN.
      socket.destroy();
      for (const fn of closers) fn(reason);
    };

    const pulse = setInterval(() => {
      if (Date.now() - state.lastSeen > TIMEOUT_MS) return close("device stopped answering");
      send(RECEIVER, NS.heartbeat, { type: "PING" });
    }, HEARTBEAT_MS);

    socket.on("data", (chunk: Buffer) => {
      state.lastSeen = Date.now();
      const { messages, rest } = unframe(concat(state.buffer, chunk));
      state.buffer = rest;
      for (const raw of messages) {
        const decoded = decode(raw);
        if (decoded.isErr()) continue;
        const message = decoded.value;
        const data = parseJson(message.payload);
        if (!data) continue;
        if (message.namespace === NS.heartbeat) {
          if (data.type === "PING") send(message.source, NS.heartbeat, { type: "PONG" });
          continue;
        }
        for (const fn of listeners) fn({ message, data });
      }
    });
    socket.on("error", (e: Error) => close(e.message));
    socket.on("close", () => close("connection closed"));

    const request: Channel["request"] = (destination, namespace, body) => {
      if (state.closed) return errAsync(fail("channel closed"));
      const requestId = state.nextId++;
      return ResultAsync.fromPromise(
        new Promise<Record<string, unknown>>((resolve, reject) => {
          const done = (r: () => void) => {
            clearTimeout(timer);
            off();
            unclose();
            r();
          };
          const off = onMessage(({ message, data }) => {
            if (message.namespace === namespace && data.requestId === requestId) done(() => resolve(data));
          });
          const onclose = (reason: string) => done(() => reject(new Error(reason)));
          closers.add(onclose);
          const unclose = () => closers.delete(onclose);
          const timer = setTimeout(() => done(() => reject(new Error(`no reply to ${String(body.type)}`))), REQUEST_MS);
          send(destination, namespace, { ...body, requestId });
        }),
        (e) => fail(e instanceof Error ? e.message : String(e), e),
      );
    };
    const onMessage: Channel["onMessage"] = (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    };

    send(RECEIVER, NS.connection, { type: "CONNECT" });
    return {
      localAddress: socket.localAddress ?? "",
      send,
      request,
      onMessage,
      onClose: (fn) => closers.add(fn),
      close: () => close("closed by skoop"),
    };
  });
