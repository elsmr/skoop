import { err, errAsync, ok, okAsync, type Result } from "neverthrow";
import * as v from "valibot";
import { type Channel, fail, type Failure, NS, open, type RA, RECEIVER } from "./channel";

// Google's Default Media Receiver: plays a URL (MP4, HLS, DASH) with a plain UI.
export const DEFAULT_MEDIA_RECEIVER = "CC1AD845";

// An Android TV app answers under its own id and names the one it was launched by.
const Application = v.object({
  appId: v.string(),
  universalAppId: v.optional(v.string()),
  sessionId: v.string(),
  transportId: v.string(),
  displayName: v.optional(v.string()),
});
export type Application = v.InferOutput<typeof Application>;
const ReceiverStatus = v.object({
  type: v.literal("RECEIVER_STATUS"),
  status: v.object({ applications: v.optional(v.array(Application), []) }),
});

// LOADING is the Android TV SDK's word for a LOAD it has taken and not yet started.
export const PlayerState = v.picklist(["IDLE", "PLAYING", "PAUSED", "BUFFERING", "LOADING"]);
export const MediaStatus = v.object({
  mediaSessionId: v.number(),
  playerState: PlayerState,
  currentTime: v.optional(v.number(), 0),
  idleReason: v.optional(v.picklist(["CANCELLED", "INTERRUPTED", "FINISHED", "ERROR"])),
  media: v.optional(v.object({ contentId: v.string(), duration: v.optional(v.nullable(v.number())) })),
});
export type MediaStatus = v.InferOutput<typeof MediaStatus>;
export const MediaStatusReply = v.object({ type: v.literal("MEDIA_STATUS"), status: v.array(MediaStatus) });
// The receiver's refusals, on either namespace.
const ErrorReply = v.object({
  type: v.picklist([
    "INVALID_REQUEST",
    "LOAD_FAILED",
    "LOAD_CANCELLED",
    "ERROR",
    "LAUNCH_ERROR",
    "INVALID_PLAYER_STATE",
  ]),
  reason: v.optional(v.string()),
});

export const parseReply =
  <T>(schema: v.GenericSchema<unknown, T>) =>
  (input: unknown): Result<T, Failure> => {
    const e = v.safeParse(ErrorReply, input);
    if (e.success) {
      const { type, reason } = e.output;
      return err(
        fail(
          reason === "INVALID_MEDIA_SESSION_ID"
            ? "nothing is loaded"
            : `the device replied ${type}${reason ? ` ${reason}` : ""}`,
        ),
      );
    }
    const r = v.safeParse(schema, input);
    return r.success ? ok(r.output) : err(fail(`unexpected reply: ${JSON.stringify(input)}`, r.issues));
  };

export type Media = {
  url: string;
  contentType: string;
  title?: string;
  subtitle?: string;
  image?: string;
  start?: number;
  // Passed through to a custom receiver as LOAD.customData.
  customData?: Record<string, unknown>;
};

export type Session = {
  app: Application;
  load: (m: Media) => RA<MediaStatus>;
  play: () => RA<MediaStatus>;
  pause: () => RA<MediaStatus>;
  stop: () => RA<MediaStatus>;
  seek: (seconds: number) => RA<MediaStatus>;
  // Closes the app on the TV (back to its ambient screen) and this channel.
  quit: () => RA<void>;
  // Undefined while nothing is loaded.
  status: () => RA<MediaStatus | undefined>;
  onStatus: (fn: (s: MediaStatus) => void) => () => void;
  // The app's own namespaces (urn:x-cast:...), JSON both ways.
  send: (namespace: string, body: Record<string, unknown>) => void;
  onMessage: (namespace: string, fn: (data: Record<string, unknown>) => void) => () => void;
  // The app went away: stopped from the TV, replaced by another sender, or the channel dropped.
  onEnd: (fn: (reason: string) => void) => void;
};

export type Device = {
  localAddress: string;
  launch: (appId: string) => RA<Session>;
  onClose: (fn: (reason: string) => void) => void;
  close: () => void;
};

// Exported for tests; `connect` is the way in.
export const session = (ch: Channel, app: Application): Session => {
  const dest = app.transportId;
  const listeners = new Set<(s: MediaStatus) => void>();
  const enders = new Set<(reason: string) => void>();
  const state: { mediaSessionId?: number; ended: boolean } = { ended: false };
  const end = (reason: string) => {
    if (state.ended) return;
    state.ended = true;
    off();
    for (const fn of enders) fn(reason);
  };
  // IDLE with a reason is a media session that ended; IDLE without one is a fresh LOAD.
  const track = (s: MediaStatus) => {
    state.mediaSessionId = s.playerState === "IDLE" && s.idleReason ? undefined : s.mediaSessionId;
    for (const fn of listeners) fn(s);
    return s;
  };
  const custom = new Map<string, Set<(data: Record<string, unknown>) => void>>();
  const off = ch.onMessage(({ message, data }) => {
    if (message.source === dest) for (const fn of custom.get(message.namespace) ?? []) fn(data);
    if (message.namespace === NS.media && message.source === dest && data.requestId === 0) {
      const r = v.safeParse(MediaStatusReply, data);
      if (r.success) r.output.status.forEach(track);
    }
    if (message.namespace === NS.connection && message.source === dest && data.type === "CLOSE")
      end("stopped on the device");
    if (message.namespace === NS.receiver) {
      const r = v.safeParse(ReceiverStatus, data);
      if (r.success && !r.output.status.applications.some((a) => a.transportId === dest)) end("replaced on the device");
    }
  });
  ch.onClose(end);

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
      : ch.request(dest, NS.media, { ...body, mediaSessionId: state.mediaSessionId }).andThen(first);

  ch.send(dest, NS.connection, { type: "CONNECT" });
  return {
    app,
    load: (m) =>
      ch
        .request(dest, NS.media, {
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
        })
        .andThen(first),
    play: () => command({ type: "PLAY" }),
    pause: () => command({ type: "PAUSE" }),
    stop: () => command({ type: "STOP" }),
    seek: (seconds) => command({ type: "SEEK", currentTime: seconds }),
    quit: () => {
      end("stopped by skoop");
      return ch.request(RECEIVER, NS.receiver, { type: "STOP", sessionId: app.sessionId }).map(() => ch.close());
    },
    status: () =>
      ch
        .request(dest, NS.media, { type: "GET_STATUS" })
        .andThen(parseReply(MediaStatusReply))
        .map((r) => {
          const [s] = r.status;
          return s ? track(s) : undefined;
        }),
    onStatus: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    send: (namespace, body) => ch.send(dest, namespace, body),
    onMessage: (namespace, fn) => {
      const set = custom.get(namespace) ?? new Set();
      custom.set(namespace, set.add(fn));
      return () => set.delete(fn);
    },
    onEnd: (fn) => enders.add(fn),
  };
};

// Exported for tests; `connect` is the way in. A Google TV starts the Android
// app registered under the id when the sender says it may (Cast Connect;
// Chromium's cast_message_util.cc CreateLaunchRequest writes the same list,
// "WEB" alone by default), the web receiver otherwise.
export const launch = (ch: Channel, appId: string): RA<Session> =>
  ch
    .request(RECEIVER, NS.receiver, { type: "LAUNCH", appId, supportedAppTypes: ["WEB", "ANDROID_TV"] })
    .andThen(parseReply(ReceiverStatus))
    .andThen((r) => {
      const app = r.status.applications.find((a) => a.appId === appId || a.universalAppId === appId);
      return app ? okAsync(session(ch, app)) : errAsync(fail(`the device did not start ${appId}`));
    });

export const connect = (host: string, port?: number): RA<Device> =>
  open(host, port).map((ch) => ({
    launch: (appId) => launch(ch, appId),
    localAddress: ch.localAddress,
    onClose: ch.onClose,
    close: ch.close,
  }));
