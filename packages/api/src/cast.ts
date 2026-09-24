import {
  type Advert,
  connect,
  DEFAULT_MEDIA_RECEIVER,
  discover,
  type Found,
  type MediaStatus,
  type Session,
} from "@skoop/cast";
import type { BunRequest } from "bun";
import { hostname } from "node:os";
import {
  errAsync,
  fail,
  fromSafe,
  getItem,
  getSetting,
  IMAGE_POSTERS,
  lanAddresses,
  lift,
  listenPort,
  log,
  okAsync,
  ownOrigin,
  publicUrl,
  putSetting,
  type RA,
} from "@skoop/core";
import * as v from "valibot";
import type { Ctx } from "./api";
import { body, imdbOf, missing } from "./http";
import { IMAGES, STORED_NAME } from "./images";
import type { Media } from "./media";
import { SubId } from "./streams";
import type * as T from "./types";

export type CastDeps = {
  // Where the TV fetches media from: the daemon at the address that reached the TV.
  base: (localAddress: string) => string;
  // A media token the TV can use at that origin, for the person casting.
  token: (origin: string, userId: number | undefined) => Promise<string>;
  // The receiver app to launch: skoop's, Google's (DEFAULT_MEDIA_RECEIVER) or the user's own.
  appId: () => string;
  file: (imdbId: string, key: string) => RA<T.MediaFile>;
  // The poster's path on this daemon, for the receiver to fetch with the media token.
  poster: (imdbId: string) => string | undefined;
  publish: (state: T.CastState) => void;
  // Whether anyone is listening; discovery is only kept fresh while they are.
  watched: () => boolean;
  // How this daemon answers a TV browsing the LAN for one; unset stays quiet.
  advert?: Advert;
  // The subtitle style each TV keeps, by device id.
  style: { get: (id: string) => T.CastStyle | undefined; put: (id: string, s: T.CastStyle) => void };
};

export type Command = { type: "play" | "pause" | "stop" } | { type: "seek"; seconds: number };

// `tvError` is the receiver's own account of the last failure, kept until the
// next load. `loading` is the load still short of its first frame: an error
// before that is the TV disowning a codec it claimed, and goes out again
// remuxed instead of being shown.
// `joined`: the app was opened on the TV itself and the daemon only listens
// in; `cast`: something was loaded onto it from here. Same protocol, not the same story.
type SessionKind = "joined" | "cast";
type Live = {
  kind: SessionKind;
  session?: Session;
  // The daemon as this TV reaches it; set once the channel is up.
  via?: string;
  view: T.CastSession;
  tvError?: string;
  loading?: { o: T.CastLoad; userId: number | undefined; fitted: Target; f: T.MediaFile };
};

// skoop's namespace on its own receiver: caps in, subtitles out.
const NS = "urn:x-cast:skoop";
// What the Android app calls itself in the box's mDNS record while it is in front (Receiver.kt setStatusText).
const RUNNING = "skoop";
// A query is a multicast packet: cheap, but not for every page load.
const ASK_EVERY_MS = 5_000;
// Position drifts from the last report; a poll keeps the slider honest.
const POLL_MS = 10_000;
// Devices announce themselves on change, not on a schedule; before their TTL
// (two minutes) runs out they are asked again.
const REFRESH_MS = 60_000;
// The receiver reports its codecs right after the sender connects.
const CAPS_MS = 3_000;

// What a status report changes on the view. IDLE with a reason is media that
// ended; IDLE without one is the receiver with nothing loaded yet (it says so
// right after launch and again as it takes a LOAD), which changes nothing.
export const patchOf = (s: MediaStatus, tvError?: string): Partial<T.CastSession> | undefined =>
  s.playerState === "IDLE" && !s.idleReason
    ? undefined
    : {
        state:
          s.playerState === "PLAYING"
            ? "playing"
            : s.playerState === "PAUSED"
              ? "paused"
              : s.playerState === "BUFFERING" || s.playerState === "LOADING"
                ? "buffering"
                : "idle",
        time: s.currentTime,
        at: new Date().toISOString(),
        duration: s.media?.duration ?? undefined,
        reason: s.idleReason === "ERROR" ? (tvError ?? "error") : s.idleReason?.toLowerCase(),
      };

// The path the page would play, taken apart: title, file, playlist or raw
// file, and the query (viewer, audio, aac, access_token).
type Target = { imdbId: string; key: string; hls: boolean; query: URLSearchParams };
export const target = (path: string): Target | undefined => {
  const m = path.match(/^\/media\/(tt\d+)\/(movie|S\d{2}E\d{2})\/(hls\/master\.m3u8|file)\?(.*)$/);
  return m && m[1] && m[2] && m[3] !== undefined
    ? { imdbId: m[1], key: m[2], hls: m[3].startsWith("hls"), query: new URLSearchParams(m[4]) }
    : undefined;
};
export const pathOf = (t: Target) => `/media/${t.imdbId}/${t.key}/${t.hls ? "hls/master.m3u8" : "file"}?${t.query}`;

// The page picked audio and remux for its own browser; with the TV's
// codecs known, original audio is kept where the TV decodes it, and a
// picture it cannot decode is refused rather than shown black. A TV that
// says it demuxes the file itself (`direct`: the app, not a browser receiver)
// gets the file as it is when it decodes both picture and sound. Dolby
// Vision counts as part of the picture: without a `dv` decoder the TV gets
// the remux, which strips it to the base layer.
export const fit = (t: Target, f: T.MediaFile, name: string, caps?: T.CastCaps): RA<Target> => {
  if (!caps || !t.hls) return okAsync(t);
  const vc = f.video?.codec;
  if (vc && !caps.codecs.includes(vc)) return errAsync(fail("api", `${name} cannot play ${vc} video`));
  const idx = Number(t.query.get("audio"));
  const audio = f.audio.find((a) => a.index === idx) ?? f.audio.find((a) => a.default) ?? f.audio[0];
  const query = new URLSearchParams(t.query);
  if (audio && caps.codecs.includes(audio.codec)) query.delete("aac");
  else query.set("aac", "");
  const picture = f.video?.hdr !== "dv" || caps.codecs.includes("dv");
  if (caps.direct && vc && picture && audio && !query.has("aac")) return okAsync({ ...t, hls: false, query });
  // Caps come only from skoop's receiver, which draws subtitles itself; text
  // tracks the SDK can see would give Google TV's overlay a CC button.
  query.set("notext", "");
  return okAsync({ ...t, query });
};

// The audio codec a failed load trusted the TV with, if it trusted it with any.
export const disowned = (t: Target, f: T.MediaFile, caps: T.CastCaps | undefined): string | undefined => {
  if (!caps || t.query.has("aac")) return undefined;
  const idx = Number(t.query.get("audio"));
  const audio = f.audio.find((a) => a.index === idx) ?? f.audio.find((a) => a.default) ?? f.audio[0];
  return audio && audio.codec !== "aac" && caps.codecs.includes(audio.codec) ? audio.codec : undefined;
};

const asCaps = (data: Record<string, unknown>): T.CastCaps | undefined =>
  data.type === "caps" && Array.isArray(data.codecs)
    ? {
        codecs: data.codecs.filter((c): c is string => typeof c === "string"),
        hdr: data.hdr === true,
        ...(data.direct === true ? { direct: true } : {}),
      }
    : undefined;
const asError = (data: Record<string, unknown>): string | undefined =>
  data.type === "error"
    ? `tv error ${String(data.code ?? "?")}${data.reason ? ` ${String(data.reason)}` : ""}`
    : undefined;

// A device found on the LAN; `until` is when its mDNS record expires.
type Known = Found & { until: number; caps?: T.CastCaps };

export const caster = ({ base, token, appId, file, poster, publish, watched, advert, style }: CastDeps) => {
  const devices = new Map<string, Known>();
  const live = new Map<string, Live>();
  // Codecs a TV claimed and then failed on; struck from every caps report until the daemon restarts.
  const distrust = new Map<string, Set<string>>();
  const learn = (id: string, caps: T.CastCaps) => {
    const known = devices.get(id);
    const no = distrust.get(id);
    if (known) devices.set(id, { ...known, caps: { ...caps, codecs: caps.codecs.filter((c) => !no?.has(c)) } });
  };
  const clock = { asked: 0 };

  const state = (): T.CastState => {
    const now = Date.now();
    return {
      devices: [...devices.values()]
        .filter((d) => d.video && d.until > now)
        .map(({ id, name, model, caps }) => ({ id, name, model, caps, subtitles: style.get(id) }))
        .toSorted((a, b) => a.name.localeCompare(b.name)),
      sessions: [...live.values()].map((l) => l.view),
    };
  };
  const announce = () => publish(state());

  const discovery = discover(
    (found) => {
      const before = devices.get(found.id);
      const now = { ...before, ...found, until: Date.now() + found.ttl * 1000 };
      devices.set(found.id, now);
      if (!before || before.name !== found.name || before.host !== found.host) {
        log.debug("cast.device", { id: found.id, name: found.name, host: found.host, video: found.video });
        announce();
      }
      // The app opened on the TV itself: joined, so what it plays shows here and a phone can take it over.
      if (found.running === RUNNING && !live.has(found.id)) void open(now, "joined");
    },
    (e) => log.warn("cast discovery failed", { err: e.message }),
    advert,
  );
  const ask = () => {
    if (Date.now() - clock.asked < ASK_EVERY_MS) return;
    clock.asked = Date.now();
    discovery.ask();
  };

  const update = (id: string, patch: Partial<T.CastSession>) => {
    const l = live.get(id);
    if (!l) return;
    live.set(id, { ...l, view: { ...l.view, ...patch } });
    announce();
  };
  const drop = (id: string) => {
    const l = live.get(id);
    if (l?.session)
      log.info(l.kind === "cast" ? "cast ended" : "tv app left", {
        device: devices.get(id)?.name ?? id,
        session: l.kind,
      });
    live.delete(id);
    announce();
  };
  const report = (id: string, s: MediaStatus) => {
    const l = live.get(id);
    if (!l) return;
    const known = devices.get(id);
    const codec =
      l.loading && s.playerState === "IDLE" && s.idleReason === "ERROR" && known?.caps
        ? disowned(l.loading.fitted, l.loading.f, known.caps)
        : undefined;
    if (codec && known?.caps && l.loading) {
      distrust.set(id, new Set([...(distrust.get(id) ?? []), codec]));
      learn(id, known.caps);
      log.warn("cast: device claimed a codec and failed on it; retrying remuxed", { device: known.name, codec });
      void load(id, l.loading.o, l.loading.userId).mapErr(log.failure);
      return;
    }
    const playing = s.playerState === "PLAYING" || s.playerState === "PAUSED";
    if (playing && l.loading) live.set(id, { ...l, loading: undefined });
    const patch = patchOf(s, l.tvError);
    if (!patch) return;
    // What the TV plays on its own shows up here too, so the page can pick it
    // up; while a load is in flight the path is the one asked for.
    const played =
      (!l.loading || playing) && s.media && URL.canParse(s.media.contentId) ? new URL(s.media.contentId) : undefined;
    update(id, played ? { ...patch, path: played.pathname + played.search } : patch);
  };

  const device = (id: string): RA<Known> => {
    const d = devices.get(id);
    return d ? okAsync(d) : errAsync(fail("not-found", `no cast device ${id}`));
  };
  const session = (id: string): RA<Session> => {
    const s = live.get(id)?.session;
    return s ? okAsync(s) : errAsync(fail("api", `nothing is casting to ${id}`));
  };

  // skoop's receiver says what it decodes as soon as we connect; Google's
  // says nothing, and the page's choices stand.
  const awaitCaps = (s: Session): Promise<T.CastCaps | undefined> =>
    new Promise((resolve) => {
      const done = (caps: T.CastCaps | undefined) => {
        clearTimeout(timer);
        off();
        resolve(caps);
      };
      const off = s.onMessage(NS, (data) => {
        const caps = asCaps(data);
        if (caps) done(caps);
      });
      const timer = setTimeout(() => done(undefined), CAPS_MS);
    });

  const wire = (d: { id: string; name: string }, s: Session) => {
    s.onStatus((st) => report(d.id, st));
    s.onEnd(() => drop(d.id));
    s.onMessage(NS, (data) => {
      const caps = asCaps(data);
      if (caps) learn(d.id, caps);
      // The TV's CC button: the pick goes back out as the track to draw, and to the page.
      if (data.type === "subtitle" && (typeof data.id === "string" || data.id === null))
        void subtitles(d.id, { subtitle: data.id }).mapErr(log.failure);
      const tvError = asError(data);
      const now = live.get(d.id);
      if (tvError && now) {
        live.set(d.id, { ...now, tvError });
        // Only what the path names is logged: its query carries a token. What
        // the TV plays on its own has no query at all (it sends a header).
        const playing = target(`${now.view.path.split("?")[0]}?`);
        log.warn("tv reported an error", {
          device: d.name,
          session: now.kind,
          err: tvError,
          imdb: playing?.imdbId,
          key: playing?.key,
          hls: playing?.hls,
        });
      }
    });
  };

  // A session already on the device is reused; otherwise the receiver app is
  // launched over a fresh channel, which stays open until the app ends.
  const open = (d: Known, kind: SessionKind): RA<{ s: Session; via: string }> => {
    const l = live.get(d.id);
    if (l?.session && l.via) return okAsync({ s: l.session, via: l.via });
    if (l) return errAsync(fail("api", `still connecting to ${d.name}`));
    live.set(d.id, {
      kind,
      view: { device: d.id, state: "connecting", path: "", time: 0, at: new Date().toISOString() },
    });
    announce();
    const app = appId();
    return connect(d.host, d.port)
      .andThen((dev) =>
        dev
          .launch(app)
          .orTee(() => dev.close())
          .map((s) => ({ s, via: base(dev.localAddress) })),
      )
      .andThen(({ s, via }) => {
        const cur = live.get(d.id);
        if (cur) live.set(d.id, { ...cur, session: s, via });
        log.info(kind === "cast" ? "cast connected" : "tv app joined", { device: d.name, app, via, session: kind });
        wire(d, s);
        return (app === DEFAULT_MEDIA_RECEIVER ? okAsync(undefined) : fromSafe(awaitCaps(s))).map((caps) => {
          if (caps) learn(d.id, caps);
          announce();
          return { s, via };
        });
      })
      .orTee((f) => {
        log.warn(kind === "cast" ? "cast connect failed" : "tv app join failed", {
          device: d.name,
          session: kind,
          scope: f.scope,
          err: f.message,
        });
        drop(d.id);
      });
  };

  const trackOf = (via: string, t: Target, f: T.MediaFile, id: string | null | undefined) => {
    if (!id) return null;
    const s = f.subtitles.find((x) => x.id === id);
    if (!s) return null;
    const bearer = t.query.get("access_token") ?? "";
    return {
      url: `${via}/media/${t.imdbId}/${t.key}/subs/${id}?access_token=${encodeURIComponent(bearer)}`,
      codec: s.codec,
      embedded: s.source === "embedded",
    };
  };

  // The page's token was minted for the page's origin; the TV fetches from
  // the daemon's own address, so it gets one of its own.
  const retoken = (t: Target, via: string, userId: number | undefined): RA<Target> =>
    fromSafe(token(via, userId)).map((bearer) => {
      const query = new URLSearchParams(t.query);
      query.set("access_token", bearer);
      return { ...t, query };
    });

  const load = (id: string, o: T.CastLoad, userId: number | undefined): RA<T.CastSession> => {
    const asked = target(o.path);
    if (!asked) return errAsync(fail("api", "not a path this daemon serves"));
    return device(id)
      .andThen((d) => open(d, "cast").map(({ s, via }) => [d, s, via] as const))
      .andThen(([d, s, via]) =>
        retoken(asked, via, userId)
          .andThen((t) =>
            file(t.imdbId, t.key).andThen((f) =>
              fit(t, f, d.name, devices.get(d.id)?.caps).map((fitted) => [f, fitted] as const),
            ),
          )
          .andThen(([f, fitted]) => {
            const path = pathOf(fitted);
            log.info("cast load", {
              device: d.name,
              imdb: asked.imdbId,
              key: asked.key,
              hls: fitted.hls,
              start: o.start,
            });
            const image = poster(asked.imdbId);
            const cur = live.get(id);
            if (cur) live.set(id, { ...cur, kind: "cast", tvError: undefined, loading: { o, userId, fitted, f } });
            update(id, {
              path,
              time: o.start ?? 0,
              state: "buffering",
              reason: undefined,
              subtitle: o.subtitle ?? undefined,
            });
            return s.load({
              url: `${via}${path}`,
              contentType: fitted.hls ? "application/x-mpegURL" : "video/mp4",
              title: o.title,
              subtitle: o.label,
              image: image ? `${via}${image}?access_token=${fitted.query.get("access_token") ?? ""}` : undefined,
              start: o.start,
              customData: {
                track: trackOf(via, fitted, f, o.subtitle),
                offset: o.offset ?? 0,
                ...(style.get(id) ?? { style: {}, styleHdr: {} }),
                hdr: f.video?.hdr !== undefined,
              },
            });
          }),
      )
      .andThen(() => {
        const l = live.get(id);
        return l ? okAsync(l.view) : errAsync(fail("cast", "the session ended while loading"));
      });
  };

  const subtitles = (id: string, o: T.CastSubtitles): RA<T.CastState> =>
    session(id).andThen((s) => {
      const l = live.get(id);
      const t = l && target(l.view.path);
      if (!t || !l.via) return errAsync(fail("api", "nothing is loaded"));
      const via = l.via;
      if (o.style !== undefined || o.styleHdr !== undefined) {
        const cur = style.get(id) ?? { style: {}, styleHdr: {} };
        style.put(id, { style: o.style ?? cur.style, styleHdr: o.styleHdr ?? cur.styleHdr });
        announce();
      }
      return file(t.imdbId, t.key).map((f) => {
        s.send(NS, {
          type: "subtitles",
          ...(o.subtitle !== undefined ? { track: trackOf(via, t, f, o.subtitle) } : {}),
          ...(o.offset !== undefined ? { offset: o.offset } : {}),
          ...(o.style !== undefined ? { style: o.style } : {}),
          ...(o.styleHdr !== undefined ? { styleHdr: o.styleHdr } : {}),
        });
        if (o.subtitle !== undefined) update(id, { subtitle: o.subtitle ?? undefined });
        return state();
      });
    });

  const command = (id: string, c: Command): RA<T.CastState> =>
    session(id)
      .andThen((s): RA<unknown> => {
        if (c.type === "play") return s.play();
        if (c.type === "pause") return s.pause();
        if (c.type === "seek") return s.seek(c.seconds);
        // Media STOP, not a quit: the app stays up so the next cast skips the launch.
        return s.stop();
      })
      .map(state);

  const poll = setInterval(() => {
    for (const l of live.values()) {
      if (l.session && l.view.state === "playing") void l.session.status().mapErr(log.failure);
    }
  }, POLL_MS);
  const refresh = setInterval(() => watched() && ask(), REFRESH_MS);

  return {
    state,
    ask,
    load,
    subtitles,
    command,
    close: () => {
      clearInterval(poll);
      clearInterval(refresh);
      discovery.close();
      for (const l of live.values()) void l.session?.quit();
    },
  };
};

const LOOPBACK_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|::1)$/;
// What the page itself would play, token included, so the daemon repeats no URL logic.
const CastPath = v.pipe(
  v.string(),
  v.regex(/^\/media\/tt\d+\/(movie|S\d{2}E\d{2})\/(hls\/master\.m3u8|file)\?[^#]*\baccess_token=/),
);
// The receiver validates style keys itself; here it only has to be an object.
const CastSubtitles = {
  subtitle: v.optional(v.nullable(SubId)),
  offset: v.optional(v.pipe(v.number(), v.minValue(-600), v.maxValue(600))),
  style: v.optional(v.record(v.string(), v.unknown())),
  styleHdr: v.optional(v.record(v.string(), v.unknown())),
};
const CastLoad = v.object({
  path: CastPath,
  start: v.optional(v.pipe(v.number(), v.minValue(0))),
  title: v.optional(v.pipe(v.string(), v.maxLength(200))),
  label: v.optional(v.pipe(v.string(), v.maxLength(200))),
  ...CastSubtitles,
});
const CastStyle = v.object({ style: v.record(v.string(), v.unknown()), styleHdr: v.record(v.string(), v.unknown()) });
// The style a TV keeps, in the settings table under its device id.
const castStyleKey = (id: string) => `cast.${id}.subtitles`;
const CastCommand = v.variant("type", [
  v.object({ type: v.picklist(["play", "pause", "stop"]) }),
  v.object({ type: v.literal("seek"), seconds: v.pipe(v.number(), v.minValue(0)) }),
  v.object({ type: v.literal("subtitles"), ...CastSubtitles }),
]);

export const castApi = (
  ctx: Ctx,
  files: Media,
  mediaToken: (issuer: string, caller: { userId?: number }) => Promise<string>,
) => {
  const { db, config, guard, respond, sse } = ctx;
  const cast = caster({
    base: (address) => ownOrigin(config, address),
    token: (origin, userId) => mediaToken(origin, { userId }),
    appId: () => config.cast.app_id,
    file: (imdbId, key) =>
      lift(imdbOf(imdbId))
        .andThen(files.files)
        .andThen((fs) => {
          const f = fs.find((x) => x.key === key);
          return f ? okAsync(f) : errAsync(missing(`no ${key} for ${imdbId}`));
        }),
    poster: (imdbId) => {
      const name = imdbOf(imdbId)
        .andThen((id) => getItem(db, id))
        .unwrapOr(undefined)?.poster;
      return name && STORED_NAME.test(name) ? `${IMAGES}/${IMAGE_POSTERS}/${name}` : undefined;
    },
    publish: (s) => sse.publish("cast", s),
    watched: () => sse.size() > 0,
    // The TV app browses for this; `url` is only there when a proxy fronts the daemon,
    // since the A record already says where the daemon itself listens.
    advert: (() => {
      const short = hostname().split(".")[0] ?? "skoop";
      const front = config.daemon.origins ? publicUrl(config) : undefined;
      const reachable = front !== undefined && !LOOPBACK_HOST.test(new URL(front).hostname);
      return {
        service: "_skoop._tcp.local",
        instance: short,
        port: listenPort(config),
        txt: { name: short, ...(reachable ? { url: front } : {}) },
        addresses: lanAddresses,
      };
    })(),
    style: {
      get: (id) => getSetting(db, castStyleKey(id), CastStyle).unwrapOr(undefined),
      put: (id, s) => putSetting(db, castStyleKey(id), s).mapErr(log.failure),
    },
  });
  return {
    cast,
    routes: {
      // The TV fetches the stream itself, so the caller's media token rides in `path`.
      "/api/cast": {
        GET: guard("media:read", () => {
          cast.ask();
          return Response.json(cast.state());
        }),
      },
      "/api/cast/:device/load": {
        POST: guard("media:read", (req: BunRequest<"/api/cast/:device/load">, _srv, caller) =>
          respond(body(req, CastLoad).andThen((o) => cast.load(req.params.device, o, caller.userId))),
        ),
      },
      "/api/cast/:device": {
        POST: guard("media:read", (req: BunRequest<"/api/cast/:device">) =>
          respond(
            body(req, CastCommand).andThen((c) =>
              c.type === "subtitles" ? cast.subtitles(req.params.device, c) : cast.command(req.params.device, c),
            ),
          ),
        ),
      },
    },
  };
};
