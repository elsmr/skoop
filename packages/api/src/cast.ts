import { connect, DEFAULT_MEDIA_RECEIVER, discover, type Found, type MediaStatus, type Session } from "@skoop/cast";
import { errAsync, fail, type Failure, okAsync, type RA } from "@skoop/core";
import type * as T from "./types";

export type CastDeps = {
  // Where the TV fetches media from: the daemon as the LAN (or the reverse proxy) sees it.
  base: () => string;
  publish: (state: T.CastState) => void;
  // Whether anyone is listening; discovery is only kept fresh while they are.
  watched: () => boolean;
  log: (f: Failure) => void;
};

export type Command = { type: "play" | "pause" | "stop" } | { type: "seek"; seconds: number };

type Live = { session?: Session; view: T.CastSession };

// A query is a multicast packet: cheap, but not for every page load.
const ASK_EVERY_MS = 5_000;
// Position drifts from the last report; a poll keeps the slider honest.
const POLL_MS = 10_000;
// Devices announce themselves on change, not on a schedule; before their TTL
// (two minutes) runs out they are asked again.
const REFRESH_MS = 60_000;

const stateOf = (s: MediaStatus): T.CastSession["state"] =>
  s.playerState === "PLAYING"
    ? "playing"
    : s.playerState === "PAUSED"
      ? "paused"
      : s.playerState === "BUFFERING"
        ? "buffering"
        : "idle";

const contentType = (path: string) => (path.includes("/hls/") ? "application/x-mpegURL" : "video/mp4");

export const caster = ({ base, publish, watched, log }: CastDeps) => {
  const devices = new Map<string, Found & { until: number }>();
  const live = new Map<string, Live>();
  const clock = { asked: 0 };

  const state = (): T.CastState => {
    const now = Date.now();
    return {
      devices: [...devices.values()]
        .filter((d) => d.video && d.until > now)
        .map(({ id, name, model }) => ({ id, name, model }))
        .toSorted((a, b) => a.name.localeCompare(b.name)),
      sessions: [...live.values()].map((l) => l.view),
    };
  };
  const announce = () => publish(state());

  const discovery = discover(
    (found) => {
      const before = devices.get(found.id);
      devices.set(found.id, { ...found, until: Date.now() + found.ttl * 1000 });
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
      reason: s.idleReason?.toLowerCase(),
    });

  const device = (id: string): RA<Found> => {
    const d = devices.get(id);
    return d ? okAsync(d) : errAsync(fail("not-found", `no cast device ${id}`));
  };
  const session = (id: string): RA<Session> => {
    const s = live.get(id)?.session;
    return s ? okAsync(s) : errAsync(fail("api", `nothing is casting to ${id}`));
  };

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
    return connect(d.host, d.port)
      .andThen((dev) => dev.launch(DEFAULT_MEDIA_RECEIVER).orTee(() => dev.close()))
      .map((s) => {
        const cur = live.get(d.id);
        if (cur) live.set(d.id, { ...cur, session: s });
        s.onStatus((st) => report(d.id, st));
        s.onEnd(() => drop(d.id));
        return s;
      })
      .orTee(() => drop(d.id));
  };

  const load = (id: string, o: T.CastLoad): RA<T.CastSession> =>
    device(id)
      .andThen(open)
      .andThen((s) => {
        update(id, { path: o.path, time: o.start ?? 0, state: "buffering", reason: undefined });
        return s.load({ url: `${base()}${o.path}`, contentType: contentType(o.path), title: o.title, start: o.start });
      })
      .andThen(() => {
        const l = live.get(id);
        return l ? okAsync(l.view) : errAsync(fail("cast", "the session ended while loading"));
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
    command,
    close: () => {
      clearInterval(poll);
      clearInterval(refresh);
      discovery.close();
      for (const l of live.values()) void l.session?.quit();
    },
  };
};
