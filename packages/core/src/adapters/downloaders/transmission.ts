import { chmod, mkdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { patient, replaceFile } from "../../files";
import * as v from "valibot";
import { log } from "../../log";
import {
  parse,
  type Downloader,
  type Hook,
  type HookEvent,
  type Release,
  type Swarm,
  type Torrent,
} from "@skoop/contract";
import { inSpan, SpanKind } from "../../telemetry";
import { toCheck } from "../check";
import { attemptAsync, err, errAsync, fail, ok, okAsync, type RA } from "@skoop/std/result";

type Cfg = { url: string; user?: string; pass?: string; download_dir?: string };

const RpcTorrent = v.object({
  id: v.number(),
  name: v.string(),
  hashString: v.string(),
  percentDone: v.number(),
  rateDownload: v.optional(v.number()),
  totalSize: v.optional(v.number()),
  uploadRatio: v.number(),
  isFinished: v.boolean(),
  status: v.number(),
  downloadDir: v.string(),
  files: v.array(v.object({ name: v.string(), length: v.number(), bytesCompleted: v.number() })),
});
type RpcTorrent = v.InferOutput<typeof RpcTorrent>;

const RpcSwarm = v.object({
  trackerStats: v.array(
    v.object({
      announce: v.string(),
      lastAnnounceResult: v.optional(v.string()),
      lastAnnouncePeerCount: v.optional(v.number()),
    }),
  ),
  peers: v.array(
    v.object({
      address: v.string(),
      port: v.number(),
      clientName: v.optional(v.string()),
      progress: v.optional(v.number()),
      rateToClient: v.optional(v.number()),
      rateToPeer: v.optional(v.number()),
    }),
  ),
});

const toSwarm = (t: v.InferOutput<typeof RpcSwarm>): Swarm => ({
  peers: t.peers.map((p) => ({
    addr: p.address.includes(":") ? `[${p.address}]:${p.port}` : `${p.address}:${p.port}`,
    client: p.clientName,
    rateDown: p.rateToClient,
    rateUp: p.rateToPeer,
    progress: p.progress,
  })),
  trackers: t.trackerStats.map((s) => ({
    url: s.announce,
    status: s.lastAnnounceResult || undefined,
    peers: s.lastAnnouncePeerCount,
  })),
});

const Session = v.looseObject({
  version: v.string(),
  "download-dir": v.string(),
  "idle-seeding-limit-enabled": v.optional(v.boolean()),
  "idle-seeding-limit": v.optional(v.number()),
});
const Added = v.object({
  "torrent-added": v.optional(v.object({ id: v.number() })),
  "torrent-duplicate": v.optional(v.object({ id: v.number() })),
});
const Envelope = v.object({ result: v.string(), arguments: v.unknown() });

const FIELDS = [
  "id",
  "name",
  "hashString",
  "percentDone",
  "rateDownload",
  "totalSize",
  "uploadRatio",
  "isFinished",
  "status",
  "downloadDir",
  "files",
];
const SCOPE = "transmission";

const rpcUrl = (url: string) => (url.endsWith("/rpc") ? url : `${url.replace(/\/$/, "")}/transmission/rpc`);

// Transmission answers the first request with 409 + a session id that must be
// echoed on every following call.
const client = (cfg: Cfg) => {
  const url = rpcUrl(cfg.url);
  const auth: Record<string, string> = cfg.user
    ? { Authorization: `Basic ${btoa(`${cfg.user}:${cfg.pass ?? ""}`)}` }
    : {};
  const post = (method: string, args: Record<string, unknown>, sessionId: string) =>
    attemptAsync(
      SCOPE,
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Transmission-Session-Id": sessionId, ...auth },
        body: JSON.stringify({ method, arguments: args }),
        signal: AbortSignal.timeout(10000),
      }),
    );
  const call = <T>(method: string, schema: v.GenericSchema<unknown, T>, args: Record<string, unknown> = {}): RA<T> =>
    inSpan(`transmission ${method}`, { kind: SpanKind.CLIENT }, () => {
      log.debug("transmission.rpc", { method });
      return session(method, schema, args);
    });
  const session = <T>(
    method: string,
    schema: v.GenericSchema<unknown, T>,
    args: Record<string, unknown>,
    sessionId = "",
  ): RA<T> =>
    post(method, args, sessionId).andThen((res) => {
      if (res.status === 409 && !sessionId)
        return session(method, schema, args, res.headers.get("X-Transmission-Session-Id") ?? "?");
      if (res.status === 401) return errAsync(fail(SCOPE, "invalid credentials"));
      if (!res.ok) return errAsync(fail(SCOPE, `${method}: HTTP ${res.status}`));
      return attemptAsync<unknown>(SCOPE, res.json())
        .andThen(parse(SCOPE, Envelope))
        .andThen((body) =>
          body.result === "success"
            ? parse(SCOPE, schema)(body.arguments)
            : err(fail(SCOPE, `${method}: ${body.result}`)),
        );
    });
  return call;
};

const toTorrent = (t: RpcTorrent): Torrent => ({
  clientId: String(t.id),
  name: t.name,
  hash: t.hashString,
  progress: t.percentDone,
  rateDown: t.rateDownload,
  sizeBytes: t.totalSize,
  ratio: t.uploadRatio,
  downloaded: t.percentDone >= 1,
  seeded: t.isFinished,
  // TR_STATUS_STOPPED; a finished torrent also sits at 0, but is then not "downloading".
  paused: t.status === 0 && t.percentDone < 1,
  downloadDir: t.downloadDir,
  files: t.files.map((f) => ({ path: f.name, bytes: f.length, doneBytes: f.bytesCompleted })),
});

const HOOK_KEYS: Record<HookEvent, string> = {
  downloaded: "script-torrent-done",
  seeded: "script-torrent-done-seeding",
};
const EVENTS: HookEvent[] = ["downloaded", "seeded"];

export const transmission = (cfg: Cfg): Downloader => {
  const rpc = client(cfg);
  const session = () => rpc("session-get", Session);
  const fire = (method: string, args: Record<string, unknown>) => rpc(method, v.unknown(), args).map(() => undefined);

  // Transmission passes no event name and no arguments to the script, so
  // each event gets its own file. The scripts live in the client's own
  // download dir: the one place its user can reach on every topology
  // without root. They only ping the daemon.
  const hook = (hookUrl: string): Hook => {
    const scriptDir = (dir: string) => join(dir, ".skoop");
    const scriptFor = (dir: string, ev: HookEvent) => join(scriptDir(dir), `transmission-${ev}.sh`);
    const body = (ev: HookEvent) =>
      [
        "#!/bin/sh",
        "# installed by skoop init: notify the Skoop daemon",
        '[ -n "$TR_TORRENT_ID" ] || exit 0',
        `url="${hookUrl}/hooks/transmission/$TR_TORRENT_ID/${ev}"`,
        'if command -v curl >/dev/null 2>&1; then exec curl -sf -m 5 -X POST "$url" >/dev/null; fi',
        'exec wget -q -T 5 --post-data="" -O /dev/null "$url"',
        "",
      ].join("\n");
    const settings = (dir: string) =>
      Object.fromEntries(
        EVENTS.flatMap((ev) => [
          [`${HOOK_KEYS[ev]}-enabled`, true],
          [`${HOOK_KEYS[ev]}-filename`, scriptFor(dir, ev)],
        ]),
      );
    const off = Object.fromEntries(EVENTS.map((ev) => [`${HOOK_KEYS[ev]}-enabled`, false]));
    const writeScripts = (dir: string) =>
      mkdir(scriptDir(dir), { recursive: true, mode: 0o755 })
        .then(() => chmod(scriptDir(dir), 0o755))
        .then(() =>
          Promise.all(
            EVENTS.map((ev) =>
              replaceFile(scriptFor(dir, ev), body(ev), 0o755).then(() => chmod(scriptFor(dir, ev), 0o755)),
            ),
          ),
        );
    // Executable by others: the client's user is not us.
    const runnable = (path: string) =>
      stat(path).then(
        (s) => (s.mode & 0o005) === 0o005,
        () => false,
      );
    return {
      install: () =>
        session().andThen((s) => {
          const dir = s["download-dir"];
          return attemptAsync("hook", writeScripts(dir))
            .andThen(() => fire("session-set", settings(dir)))
            .map(() => EVENTS.map((ev) => scriptFor(dir, ev)));
        }),
      uninstall: () =>
        session().andThen((s) =>
          fire("session-set", off).andThen(() =>
            attemptAsync(
              "hook",
              Promise.all(EVENTS.map((ev) => patient(() => rm(scriptFor(s["download-dir"], ev), { force: true })))),
            ).map(() => undefined),
          ),
        ),
      status: () =>
        session().andThen((s) => {
          const dir = s["download-dir"];
          const installed = Object.entries(settings(dir)).every(([k, val]) => s[k] === val);
          if (!installed) return okAsync({ installed, detail: "not installed" });
          return attemptAsync(
            "hook",
            Promise.all([runnable(scriptDir(dir)), ...EVENTS.map((ev) => runnable(scriptFor(dir, ev)))]),
          ).map((runs) => ({
            installed,
            detail: scriptDir(dir),
            problem: runs.every(Boolean) ? undefined : `${scriptDir(dir)} is not executable by the client's user`,
          }));
        }),
    };
  };

  return {
    name: SCOPE,
    add: (release: Release, opts) => {
      const filename = release.magnet ?? release.url;
      if (!filename) return errAsync(fail(SCOPE, "release has neither magnet nor url"));
      return rpc("torrent-add", Added, { filename })
        .andThen((res) => {
          const id = (res["torrent-added"] ?? res["torrent-duplicate"])?.id;
          return id === undefined ? err(fail(SCOPE, "add returned no id")) : ok(id);
        })
        .andThen((id) =>
          fire("torrent-set", { ids: [id], seedRatioLimit: opts.seedRatio, seedRatioMode: 1 }).map(() => String(id)),
        );
    },
    list: () =>
      rpc("torrent-get", v.object({ torrents: v.array(RpcTorrent) }), { fields: FIELDS }).map((r) =>
        r.torrents.map(toTorrent),
      ),
    swarm: (clientId) =>
      rpc("torrent-get", v.object({ torrents: v.array(RpcSwarm) }), {
        ids: [Number(clientId)],
        fields: ["trackerStats", "peers"],
      }).andThen((r) => {
        const [t] = r.torrents;
        return t ? ok(toSwarm(t)) : err(fail(SCOPE, `torrent ${clientId} is not in the client`));
      }),
    remove: (clientId, deleteData) =>
      fire("torrent-remove", { ids: [Number(clientId)], "delete-local-data": deleteData }),
    pause: (clientId, paused) => fire(paused ? "torrent-stop" : "torrent-start", { ids: [Number(clientId)] }),
    downloadDir: () => (cfg.download_dir ? okAsync(cfg.download_dir) : session().map((s) => s["download-dir"])),
    hook,
    // The client's idle limit ends seeding regardless of our ratio target;
    // say so rather than let seed_ratio look authoritative.
    test: () =>
      toCheck(
        SCOPE,
        session(),
        (s) =>
          `v${s.version} at ${cfg.url}${
            s["idle-seeding-limit-enabled"]
              ? ` · idle-seeding-limit ${s["idle-seeding-limit"]} min: torrents finish early when no peers, whatever seed_ratio says`
              : ""
          }`,
      ),
  };
};
