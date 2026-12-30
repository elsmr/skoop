import * as v from "valibot";
import { log } from "../../log";
import { parse, type Downloader, type Hook, type Release, type Swarm, type Torrent } from "@skoop/contract";
import { inSpan, SpanKind } from "../../telemetry";
import { toCheck } from "../check";
import { fetchTorrent, keyOf } from "./torrent";
import { attemptAsync, err, errAsync, fail, fromSafe, ok, okAsync, present, type RA } from "@skoop/std/result";

type Cfg = { url: string; user?: string; pass?: string; download_dir?: string };

const Info = v.object({
  hash: v.string(),
  name: v.string(),
  progress: v.number(),
  dlspeed: v.optional(v.number()),
  size: v.optional(v.number()),
  ratio: v.number(),
  ratio_limit: v.number(),
  state: v.string(),
  save_path: v.string(),
});
type Info = v.InferOutput<typeof Info>;
const File = v.object({ name: v.string(), size: v.number(), progress: v.number() });
const Tracker = v.object({ url: v.string(), status: v.number(), num_peers: v.number() });
const Peers = v.object({
  peers: v.optional(
    v.record(
      v.string(),
      v.object({
        client: v.optional(v.string()),
        downloaded: v.optional(v.number()),
        dl_speed: v.optional(v.number()),
        up_speed: v.optional(v.number()),
        progress: v.optional(v.number()),
      }),
    ),
  ),
});
const TRACKER_STATUS = ["disabled", "not contacted", "working", "updating", "not working"];
const Prefs = v.object({ autorun_enabled: v.boolean(), autorun_program: v.string(), save_path: v.string() });

const SCOPE = "qbittorrent";
const SEEDED_STATES = new Set(["pausedUP", "stoppedUP"]);
const PAUSED_STATES = new Set(["pausedDL", "stoppedDL"]);

// The WebUI API authenticates with a cookie from /auth/login; qBittorrent
// itself has no session-less mode, so every call logs in first.
const client = (cfg: Cfg) => {
  const base = `${cfg.url.replace(/\/$/, "")}/api/v2`;
  const login = (): RA<string> =>
    attemptAsync(
      SCOPE,
      fetch(`${base}/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Referer: cfg.url },
        body: new URLSearchParams({ username: cfg.user ?? "", password: cfg.pass ?? "" }),
        signal: AbortSignal.timeout(10000),
      }),
    ).andThen((res) => {
      const cookie = res.headers.get("set-cookie")?.split(";")[0];
      if (res.status === 403) return err(fail(SCOPE, "IP banned after failed logins"));
      if (!res.ok || !cookie) return err(fail(SCOPE, "invalid credentials"));
      return ok(cookie);
    });
  const call = (path: string, body?: URLSearchParams | FormData): RA<Response> =>
    inSpan(`qbittorrent ${path.split("?")[0]}`, { kind: SpanKind.CLIENT }, () => {
      log.debug("qbittorrent.api", { path: path.split("?")[0] });
      return authed(path, body);
    });
  const authed = (path: string, body?: URLSearchParams | FormData): RA<Response> =>
    login().andThen((cookie) =>
      attemptAsync(
        SCOPE,
        fetch(`${base}/${path}`, {
          method: body ? "POST" : "GET",
          headers: { Cookie: cookie },
          body,
          signal: AbortSignal.timeout(10000),
        }),
      ).andThen((res) => (res.ok ? ok(res) : err(fail(SCOPE, `${path}: HTTP ${res.status}`)))),
    );
  const json = <T>(path: string, schema: v.GenericSchema<unknown, T>, body?: URLSearchParams | FormData): RA<T> =>
    call(path, body)
      .andThen((res) => attemptAsync<unknown>(SCOPE, res.json()))
      .andThen(parse(SCOPE, schema));
  const text = (path: string, body?: URLSearchParams | FormData): RA<string> =>
    call(path, body).andThen((res) => attemptAsync(SCOPE, res.text()));
  return { json, text };
};

export const qbittorrent = (cfg: Cfg): Downloader => {
  const api = client(cfg);
  const files = (hash: string): RA<Torrent["files"]> =>
    api
      .json(`torrents/files?hash=${hash}`, v.array(File))
      .map((fs) => fs.map((f) => ({ path: f.name, bytes: f.size, doneBytes: Math.round(f.size * f.progress) })));
  // The DHT, PeX and LSD rows qBittorrent lists among the trackers are not URLs.
  const swarm = (hash: string): RA<Swarm> =>
    api.json(`torrents/trackers?hash=${hash}`, v.array(Tracker)).andThen((trackers) =>
      api.json(`sync/torrentPeers?hash=${hash}`, Peers).map((p) => ({
        peers: Object.entries(p.peers ?? {}).map(([addr, peer]) => ({
          addr,
          client: peer.client,
          downloadedBytes: peer.downloaded,
          rateDown: peer.dl_speed,
          rateUp: peer.up_speed,
          progress: peer.progress,
        })),
        trackers: trackers
          .filter((t) => URL.canParse(t.url))
          .map((t) => ({
            url: t.url,
            status: TRACKER_STATUS[t.status],
            peers: t.num_peers < 0 ? undefined : t.num_peers,
          })),
      })),
    );
  const toTorrent = (t: Info, listed: Torrent["files"]): Torrent => ({
    clientId: t.hash,
    name: t.name,
    hash: t.hash,
    progress: t.progress,
    rateDown: t.dlspeed,
    sizeBytes: t.size,
    ratio: t.ratio,
    downloaded: t.progress >= 1,
    seeded: SEEDED_STATES.has(t.state) || (t.ratio_limit > 0 && t.ratio >= t.ratio_limit),
    paused: PAUSED_STATES.has(t.state),
    downloadDir: t.save_path,
    files: listed,
  });

  // qBittorrent only fires on download completion; seed completion is
  // observed by `process` via ratio.
  // qBittorrent substitutes %I itself, so no script is needed: the client
  // runs curl directly.
  const hook = (hookUrl: string): Hook => {
    const program = `curl -sf -m 5 -X POST "${hookUrl}/hooks/qbittorrent/%I/downloaded"`;
    const prefs = () => api.json("app/preferences", Prefs);
    const setPrefs = (json: Record<string, unknown>) =>
      api.text("app/setPreferences", new URLSearchParams({ json: JSON.stringify(json) })).map(() => undefined);
    return {
      install: () => setPrefs({ autorun_enabled: true, autorun_program: program }).map(() => [program]),
      uninstall: () => setPrefs({ autorun_enabled: false }),
      status: () =>
        prefs().map((p) => {
          const installed = p.autorun_enabled && p.autorun_program === program;
          return { installed, detail: installed ? "run-on-completion → curl" : "not installed" };
        }),
    };
  };

  return {
    name: SCOPE,
    add: (release: Release, opts) => {
      const url = release.magnet ?? release.url;
      const key = keyOf(release);
      const ratioLimit = String(opts.seedRatio);
      // qBittorrent lists a torrent by its hash in hex; a magnet may have it in base32.
      const addUrl = (urls: string, hash = "") =>
        hash.length === 40
          ? api.text("torrents/add", new URLSearchParams({ urls, ratioLimit })).map(() => hash)
          : errAsync(fail(SCOPE, "release has no info hash; qBittorrent returns none on add"));
      if (!url) return errAsync(fail(SCOPE, "release has neither magnet nor url"));
      if (key?.length === 40 || !release.url) return addUrl(url, key);
      return fetchTorrent(SCOPE, release.url).andThen(({ source, infoHash }) => {
        if (typeof source === "string") return addUrl(source, infoHash);
        // Handed over as the file just read: a link may be good for one download only.
        const form = new FormData();
        form.set("torrents", new Blob([source], { type: "application/x-bittorrent" }), "skoop.torrent");
        form.set("ratioLimit", ratioLimit);
        return api.text("torrents/add", form).map(() => infoHash);
      });
    },
    list: () =>
      api
        .json("torrents/info", v.array(Info))
        .andThen((infos) =>
          fromSafe(
            Promise.all(
              infos.map((t) =>
                files(t.hash)
                  .map((fs) => toTorrent(t, fs))
                  .unwrapOr(undefined),
              ),
            ),
          ),
        )
        .map(present),
    swarm,
    remove: (clientId, deleteData) =>
      api
        .text("torrents/delete", new URLSearchParams({ hashes: clientId, deleteFiles: String(deleteData) }))
        .map(() => undefined),
    // 5.x renamed pause/resume to stop/start and dropped the old names.
    pause: (clientId, paused) => {
      const hashes = new URLSearchParams({ hashes: clientId });
      return api
        .text(paused ? "torrents/stop" : "torrents/start", hashes)
        .orElse(() => api.text(paused ? "torrents/pause" : "torrents/resume", hashes))
        .map(() => undefined);
    },
    downloadDir: () =>
      cfg.download_dir ? okAsync(cfg.download_dir) : api.json("app/preferences", Prefs).map((p) => p.save_path),
    hook,
    test: () => toCheck(SCOPE, api.text("app/version"), (ver) => `${ver} at ${cfg.url}`),
  };
};
