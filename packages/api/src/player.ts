import type { ServerWebSocket, WebSocketHandler } from "bun";
import {
  type Application,
  fail,
  type MediaStatus,
  MediaStatusReply,
  parseReply,
  type RA,
  type Session,
} from "@skoop/cast";
import { errAsync, okAsync, parseJson, ResultAsync } from "@skoop/core";
import * as v from "valibot";

// The TV app as a cast target: one WebSocket, JSON text frames, the Cast
// media channel's messages (LOAD, PLAY, PAUSE, SEEK, STOP, GET_STATUS, and
// MEDIA_STATUS back with the requestId) next to the app's own (hello, caps,
// subtitle, error in; subtitles out). There are no namespaces on the wire:
// `type` tells the two apart, so the caster drives the TV through the same
// Session as a Chromecast.

export const Hello = v.object({
  type: v.literal("hello"),
  name: v.string(),
  model: v.string(),
  caps: v.object({ codecs: v.array(v.string()), hdr: v.boolean() }),
});
export type Hello = v.InferOutput<typeof Hello>;

// Set on the upgrade: the daemon's address the TV connected through.
export type Via = { via: string };
type Socket = Pick<ServerWebSocket<Via>, "send" | "close">;

const Frame = v.record(v.string(), v.unknown());
const REQUEST_MS = 10_000;
// Bun closes a socket silent for this long; its own pings (on by default)
// keep a live one from going silent.
const IDLE_S = 60;

export type Player = Session & {
  receive: (data: Record<string, unknown>) => void;
  end: (reason: string) => void;
};

// Exported for tests; `players` is the way in.
export const player = (ws: Socket, app: Application): Player => {
  const listeners = new Set<(s: MediaStatus) => void>();
  const custom = new Set<(data: Record<string, unknown>) => void>();
  const enders = new Set<(reason: string) => void>();
  const pending = new Map<number, (reply: Record<string, unknown> | Error) => void>();
  const state: { nextId: number; mediaSessionId?: number; ended: boolean } = { nextId: 1, ended: false };

  const end = (reason: string) => {
    if (state.ended) return;
    state.ended = true;
    for (const settle of pending.values()) settle(new Error(reason));
    for (const fn of enders) fn(reason);
  };
  // IDLE with a reason is a media session that ended; IDLE without one is a fresh LOAD.
  const track = (s: MediaStatus) => {
    state.mediaSessionId = s.playerState === "IDLE" && s.idleReason ? undefined : s.mediaSessionId;
    for (const fn of listeners) fn(s);
    return s;
  };
  const send = (body: Record<string, unknown>) => {
    if (!state.ended) ws.send(JSON.stringify(body));
  };
  const request = (body: Record<string, unknown>): RA<Record<string, unknown>> => {
    if (state.ended) return errAsync(fail(`${app.displayName} is gone`));
    const requestId = state.nextId++;
    return ResultAsync.fromPromise(
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const settle = (reply: Record<string, unknown> | Error) => {
          clearTimeout(timer);
          pending.delete(requestId);
          if (reply instanceof Error) reject(reply);
          else resolve(reply);
        };
        const timer = setTimeout(() => settle(new Error(`no reply to ${String(body.type)}`)), REQUEST_MS);
        pending.set(requestId, settle);
        send({ ...body, requestId });
      }),
      (e) => fail(e instanceof Error ? e.message : String(e), e),
    );
  };
  const first = (reply: Record<string, unknown>): RA<MediaStatus> =>
    parseReply(MediaStatusReply)(reply)
      .asyncAndThen((r) => {
        const [s] = r.status;
        return s ? okAsync(s) : errAsync(fail("nothing is loaded"));
      })
      .map(track);
  const command = (body: Record<string, unknown>): RA<MediaStatus> =>
    state.mediaSessionId === undefined
      ? errAsync(fail("nothing is loaded"))
      : request({ ...body, mediaSessionId: state.mediaSessionId }).andThen(first);

  return {
    app,
    receive: (data) => {
      const requestId = typeof data.requestId === "number" ? data.requestId : 0;
      const settle = pending.get(requestId);
      if (settle) return settle(data);
      if (data.type === "MEDIA_STATUS") {
        const r = v.safeParse(MediaStatusReply, data);
        if (r.success) r.output.status.forEach(track);
        return;
      }
      for (const fn of custom) fn(data);
    },
    end,
    load: (m) =>
      request({
        type: "LOAD",
        autoplay: true,
        currentTime: m.start ?? 0,
        customData: m.customData,
        media: {
          contentId: m.url,
          contentType: m.contentType,
          streamType: "BUFFERED",
          metadata: {
            metadataType: 0,
            title: m.title,
            subtitle: m.subtitle,
            images: m.image ? [{ url: m.image }] : [],
          },
        },
      }).andThen(first),
    play: () => command({ type: "PLAY" }),
    pause: () => command({ type: "PAUSE" }),
    stop: () => command({ type: "STOP" }),
    seek: (seconds) => command({ type: "SEEK", currentTime: seconds }),
    // An app on a TV is not ours to close; the socket is.
    quit: () => {
      end("stopped by skoop");
      ws.close(1001, "skoop stopping");
      return okAsync(undefined);
    },
    status: () =>
      request({ type: "GET_STATUS" })
        .andThen(parseReply(MediaStatusReply))
        .map((r) => {
          const [s] = r.status;
          return s ? track(s) : undefined;
        }),
    onStatus: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    send: (_namespace, body) => send(body),
    onMessage: (_namespace, fn) => {
      custom.add(fn);
      return () => custom.delete(fn);
    },
    onEnd: (fn) => enders.add(fn),
  };
};

// The first frame must be a hello; from then on the socket is a Session the
// caster owns until it closes.
export const players = (attach: (id: string, tv: Hello, s: Session, via: string) => void): WebSocketHandler<Via> => {
  const open = new Map<ServerWebSocket<Via>, Player>();
  return {
    idleTimeout: IDLE_S,
    message: (ws, raw) => {
      const frame = typeof raw === "string" ? parseJson("player", Frame, raw) : undefined;
      if (!frame?.isOk()) return;
      const p = open.get(ws);
      if (p) return p.receive(frame.value);
      const hello = v.safeParse(Hello, frame.value);
      if (!hello.success) return ws.close(1008, "hello first");
      const id = crypto.randomUUID();
      const s = player(ws, { appId: "skoop-tv", sessionId: id, transportId: id, displayName: hello.output.name });
      open.set(ws, s);
      attach(id, hello.output, s, ws.data.via);
    },
    close: (ws, code, reason) => {
      open.get(ws)?.end(reason || `socket closed (${code})`);
      open.delete(ws);
    },
  };
};
