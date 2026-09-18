import { connect, DEFAULT_MEDIA_RECEIVER, discover, type Found, type MediaStatus, type Session } from "@skoop/cast";
import { errAsync, fail, type Failure, fromSafe, okAsync, type RA } from "@skoop/core";
import type * as T from "./types";

export type CastDeps = {
  // Where the TV fetches media from: the daemon as the LAN (or the reverse proxy) sees it.
  base: () => string;
  // The receiver app to launch: skoop's, Google's (DEFAULT_MEDIA_RECEIVER) or the user's own.
  appId: () => string;
  file: (imdbId: string, key: string) => RA<T.MediaFile>;
  // The provider's poster URL, public; the TV fetches it directly.
  poster: (imdbId: string) => string | undefined;
  publish: (state: T.CastState) => void;
  // Whether anyone is listening; discovery is only kept fresh while they are.
  watched: () => boolean;
  log: (f: Failure) => void;
};

export type Command = { type: "play" | "pause" | "stop" } | { type: "seek"; seconds: number };

// `tvError` is the receiver's own account of the last failure, kept until the next load.
type Live = { session?: Session; view: T.CastSession; tvError?: string };

// skoop's namespace on its own receiver: caps in, subtitles out.
const NS = "urn:x-cast:skoop";
// A query is a multicast packet: cheap, but not for every page load.
const ASK_EVERY_MS = 5_000;
// Position drifts from the last report; a poll keeps the slider honest.
const POLL_MS = 10_000;
// Devices announce themselves on change, not on a schedule; before their TTL
// (two minutes) runs out they are asked again.
const REFRESH_MS = 60_000;
// The receiver reports its codecs right after the sender connects.
const CAPS_MS = 3_000;
// A TV that fails before its first frame with original audio kept gets the same load remuxed.
const SETTLE_MS = 30_000;

const stateOf = (s: MediaStatus): T.CastSession["state"] =>
  s.playerState === "PLAYING"
    ? "playing"
    : s.playerState === "PAUSED"
      ? "paused"
      : s.playerState === "BUFFERING"
        ? "buffering"
        : "idle";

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
// picture it cannot decode is refused rather than shown black.
export const fit = (t: Target, f: T.MediaFile, name: string, caps?: T.CastCaps): RA<Target> => {
  if (!caps || !t.hls) return okAsync(t);
  const vc = f.video?.codec;
  if (vc && !caps.codecs.includes(vc)) return errAsync(fail("api", `${name} cannot play ${vc} video`));
  const idx = Number(t.query.get("audio"));
  const audio = f.audio.find((a) => a.index === idx) ?? f.audio.find((a) => a.default) ?? f.audio[0];
  const query = new URLSearchParams(t.query);
  if (audio && caps.codecs.includes(audio.codec)) query.delete("aac");
  else query.set("aac", "");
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
    ? { codecs: data.codecs.filter((c): c is string => typeof c === "string"), hdr: data.hdr === true }
    : undefined;
const asError = (data: Record<string, unknown>): string | undefined =>
  data.type === "error"
    ? `tv error ${String(data.code ?? "?")}${data.reason ? ` ${String(data.reason)}` : ""}`
    : undefined;

export const caster = ({ base, appId, file, poster, publish, watched, log }: CastDeps) => {
  const devices = new Map<string, Found & { until: number; caps?: T.CastCaps }>();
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
        .map(({ id, name, model, caps }) => ({ id, name, model, caps }))
        .toSorted((a, b) => a.name.localeCompare(b.name)),
      sessions: [...live.values()].map((l) => l.view),
    };
  };
  const announce = () => publish(state());

  const discovery = discover(
    (found) => {
      const before = devices.get(found.id);
      devices.set(found.id, { ...before, ...found, until: Date.now() + found.ttl * 1000 });
      if (!before || before.name !== found.name || before.host !== found.host) announce();
    },
    (e) => log(fail("cast", `discovery: ${e.message}`, e)),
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
    live.delete(id);
    announce();
  };
  const report = (id: string, s: MediaStatus) =>
    update(id, {
      state: stateOf(s),
      time: s.currentTime,
      at: new Date().toISOString(),
      duration: s.media?.duration ?? undefined,
      reason: s.idleReason === "ERROR" ? (live.get(id)?.tvError ?? "error") : s.idleReason?.toLowerCase(),
    });

  const device = (id: string): RA<Found & { caps?: T.CastCaps }> => {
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

  // A session already on the device is reused; otherwise the receiver app is
  // launched over a fresh channel, which stays open until the app ends.
  const open = (d: Found): RA<Session> => {
    const l = live.get(d.id);
    if (l?.session) return okAsync(l.session);
    if (l) return errAsync(fail("api", `still connecting to ${d.name}`));
    live.set(d.id, {
      view: { device: d.id, state: "connecting", path: "", time: 0, at: new Date().toISOString() },
    });
    announce();
    const app = appId();
    return connect(d.host, d.port)
      .andThen((dev) => dev.launch(app).orTee(() => dev.close()))
      .andThen((s) => {
        const cur = live.get(d.id);
        if (cur) live.set(d.id, { ...cur, session: s });
        s.onStatus((st) => report(d.id, st));
        s.onEnd(() => drop(d.id));
        s.onMessage(NS, (data) => {
          const caps = asCaps(data);
          if (caps) learn(d.id, caps);
          const tvError = asError(data);
          const now = live.get(d.id);
          if (tvError && now) {
            live.set(d.id, { ...now, tvError });
            log(fail("cast", `${d.name}: ${tvError}`));
          }
        });
        return (app === DEFAULT_MEDIA_RECEIVER ? okAsync(undefined) : fromSafe(awaitCaps(s))).map((caps) => {
          if (caps) learn(d.id, caps);
          announce();
          return s;
        });
      })
      .orTee(() => drop(d.id));
  };

  const trackOf = (t: Target, f: T.MediaFile, id: string | null | undefined) => {
    if (!id) return null;
    const s = f.subtitles.find((x) => x.id === id);
    if (!s) return null;
    const token = t.query.get("access_token") ?? "";
    return {
      url: `${base()}/media/${t.imdbId}/${t.key}/subs/${id}?access_token=${encodeURIComponent(token)}`,
      codec: s.codec,
      embedded: s.source === "embedded",
    };
  };

  // Until the first frame, an error is taken as the TV disowning a codec it
  // claimed: the claim is withdrawn and the same load goes out remuxed.
  const settle = (id: string, s: Session, o: T.CastLoad, fitted: Target, f: T.MediaFile) => {
    const path = pathOf(fitted);
    const done = () => {
      clearTimeout(timer);
      off();
    };
    const timer = setTimeout(done, SETTLE_MS);
    const off = s.onStatus((st) => {
      if (live.get(id)?.view.path !== path) return done();
      if (st.playerState === "PLAYING" || st.playerState === "PAUSED") return done();
      if (st.playerState !== "IDLE" || st.idleReason !== "ERROR") return;
      done();
      const known = devices.get(id);
      const codec = known?.caps && disowned(fitted, f, known.caps);
      if (!codec || !known?.caps) return;
      distrust.set(id, new Set([...(distrust.get(id) ?? []), codec]));
      learn(id, known.caps);
      log(fail("cast", `${known.name} claimed ${codec} and failed on it; retrying remuxed`));
      void load(id, o).mapErr(log);
    });
  };

  const load = (id: string, o: T.CastLoad): RA<T.CastSession> => {
    const t = target(o.path);
    if (!t) return errAsync(fail("api", "not a path this daemon serves"));
    return device(id)
      .andThen((d) => open(d).map((s) => [d, s] as const))
      .andThen(([d, s]) =>
        file(t.imdbId, t.key)
          .andThen((f) => fit(t, f, d.name, devices.get(d.id)?.caps).map((fitted) => [f, fitted] as const))
          .andThen(([f, fitted]) => {
            const path = pathOf(fitted);
            const cur = live.get(id);
            if (cur) live.set(id, { ...cur, tvError: undefined });
            update(id, {
              path,
              time: o.start ?? 0,
              state: "buffering",
              reason: undefined,
              subtitle: o.subtitle ?? undefined,
            });
            settle(id, s, o, fitted, f);
            return s.load({
              url: `${base()}${path}`,
              contentType: fitted.hls ? "application/x-mpegURL" : "video/mp4",
              title: o.title,
              subtitle: o.label,
              image: poster(t.imdbId),
              start: o.start,
              customData: {
                track: trackOf(fitted, f, o.subtitle),
                offset: o.offset ?? 0,
                style: o.style ?? {},
                styleHdr: o.styleHdr ?? {},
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
      if (!t) return errAsync(fail("api", "nothing is loaded"));
      return file(t.imdbId, t.key).map((f) => {
        s.send(NS, {
          type: "subtitles",
          ...(o.subtitle !== undefined ? { track: trackOf(t, f, o.subtitle) } : {}),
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
        return s.quit();
      })
      .map(state);

  const poll = setInterval(() => {
    for (const l of live.values()) {
      if (l.session && l.view.state === "playing") void l.session.status().mapErr(log);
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
