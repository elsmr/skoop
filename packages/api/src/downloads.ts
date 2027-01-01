import { basename } from "node:path";
import type { BunRequest } from "bun";
import {
  DownloadRow,
  hideKeys,
  hideMagnetKeys,
  invalid,
  isHookEvent,
  parse,
  type Download,
  type Enrichment,
} from "@skoop/contract";
import {
  annotate,
  ClientAdd,
  ClientRenamed,
  log,
  CLIENTS,
  type Db,
  getDownload,
  type DownloadView,
  listEnrichments,
  listEvents,
  parseRelease,
} from "@skoop/core";
import type * as T from "@skoop/contract";
import type { Ctx } from "./api";
import { body, failures, missing, urlOf } from "./http";
import type { Handlers } from "./ops";
import * as v from "valibot";
import { errAsync, type Failure, lift, okAsync, type R, type RA } from "@skoop/std/result";

// Recorded on download.requested. A client of our own other than the CLI is
// a frontend; any other client reaches downloads only through /mcp, its
// token being bound to that resource.
const viaOf = (client: string | undefined): "cli" | "web" | "mcp" =>
  client === CLIENTS.cli.id
    ? "cli"
    : client === undefined || Object.values(CLIENTS).some((c) => c.id === client)
      ? "web"
      : "mcp";

// The subtitles enricher's rows, by outcome; a skipped file has nothing left to fetch.
export const subsOf = (rows: Enrichment[]): T.SubsSummary =>
  rows
    .filter((e) => e.enricher === "subtitles")
    .reduce(
      (s, e) =>
        e.state === "done" || e.state === "skipped"
          ? { ...s, done: s.done + 1 }
          : e.state === "pending"
            ? { ...s, pending: s.pending + 1 }
            : { ...s, failed: s.failed + 1 },
      { done: 0, pending: 0, failed: 0 },
    );

export const rowsOf = (db: Db) => {
  // Why a download failed lives in its events, not on the row.
  const reasonOf = (j: Download): string | undefined => {
    if (j.state !== "failed") return undefined;
    const last = listEvents(db, j.id)
      .unwrapOr([])
      .toReversed()
      .find((e) => /\.(failed|abandoned|swapped)$/.test(e.type));
    if (!last) return undefined;
    if (last.type === "download.abandoned") return "removed";
    if (last.type === "download.swapped") {
      const to = Number(last.payload.to);
      const title = getDownload(db, to).unwrapOr(undefined)?.release.title;
      return title ? `swapped for ${title}` : "swapped";
    }
    const r = last.payload.reason;
    return typeof r === "string" ? r : last.type;
  };
  // Everything known of a download, what its detail starts from.
  const fullOf = ({ download, item, torrent, subs, stream }: DownloadView) => {
    const { resolution, source, codec, hdr } = parseRelease(download.release.title);
    return {
      ...withoutKeys(download),
      item,
      torrent,
      subs,
      reason: reasonOf(download),
      quality: { resolution, source, codec, hdr },
      stream,
    };
  };
  // Rows are the full download cut to DownloadRow's schema, which leaves out
  // the magnet, the title's detail and the files' folders.
  const rowsFor = (views: DownloadView[]): R<T.DownloadRow[]> =>
    parse(
      "reply",
      v.array(DownloadRow),
    )(
      views.map((view) => ({
        ...fullOf(view),
        torrent: view.torrent && {
          ...view.torrent,
          files: view.torrent.files.map((f) => ({ ...f, name: basename(f.path) })),
        },
        subs: subsOf(view.subs),
      })),
    );
  return { fullOf, rowsFor };
};

// An indexer's link to a .torrent has the API key or passkey it was asked with, a private tracker's
// address the passkey too, and whoever sees a download need not be allowed to see those.
export const withoutKeys = <X extends { release: T.Release }>(x: X): X => ({
  ...x,
  release: { ...x.release, url: undefined, magnet: x.release.magnet && hideMagnetKeys(x.release.magnet) },
});

export const downloadHandlers = (
  ctx: Ctx,
): Pick<
  Handlers,
  | "addDownload"
  | "getDownload"
  | "removeDownload"
  | "pauseDownload"
  | "swapRelease"
  | "reannounce"
  | "addPeer"
  | "enrichDownload"
  | "processAll"
> => {
  const { pl, db, publish, item } = ctx;
  const { fullOf } = rowsOf(db);
  const download = (id: number): RA<Download> =>
    lift(getDownload(db, id)).andThen((j) => (j ? okAsync(j) : errAsync(missing(`no download ${id}`))));
  const downloadDetail = (id: number): RA<T.DownloadDetail> =>
    download(id)
      .andThen((j) => pl.views([j]))
      .andThen((rows) => {
        const [row] = rows;
        return row
          ? lift(listEvents(db, row.download.id)).andThen((events) =>
              swarmOf(row.download, row.torrent).map((swarm) => ({ ...fullOf(row), events, ...swarm })),
            )
          : errAsync(missing(`no download ${id}`));
      });
  // Peers, trackers and what can be asked of them are extra: a client that
  // cannot say leaves them out of the detail.
  type SwarmDetail = Pick<T.DownloadDetail, "swarm" | "reannounce" | "addPeer">;
  const swarmOf = (j: Download, torrent: T.Torrent | undefined): RA<SwarmDetail> => {
    const quiet = <V>(f: Failure, value: V) => {
      log.failure(f);
      return okAsync(value);
    };
    return torrent
      ? pl
          .downloader(j.client)
          .andThen((d) =>
            (d.swarm ? d.swarm(j.clientId).orElse((f) => quiet(f, undefined)) : okAsync(undefined)).map((swarm) => ({
              swarm: swarm && { ...swarm, trackers: swarm.trackers.map((t) => ({ ...t, url: hideKeys(t.url) })) },
              reannounce: d.reannounce !== undefined,
              addPeer: d.addPeer !== undefined,
            })),
          )
          .orElse((f) => quiet<SwarmDetail>(f, {}))
      : okAsync({});
  };
  const cannot = (d: T.Downloader, what: string) =>
    errAsync(invalid(`its client cannot ${what}`, "client_cannot", { client: d.name }));
  return {
    addDownload: ({ body: { imdbId, ...r }, caller }) =>
      item(imdbId)
        .andThen((i) => pl.request(i, { ...r, by: { via: viaOf(caller.client) } }))
        .map((added) => ({ ...added, downloads: added.downloads.map(withoutKeys) }))
        .andTee(publish),
    getDownload: ({ params }) => downloadDetail(params.id),
    removeDownload: ({ params, query }) =>
      download(params.id)
        .andThen((j) => pl.abandon(j, !query.keepFiles))
        .map(withoutKeys)
        .andTee(publish),
    pauseDownload: ({ params, body: p }) =>
      download(params.id)
        .andThen((j) =>
          j.state !== "downloading"
            ? errAsync(
                invalid(`download ${j.id} is ${j.state}, not downloading`, "download_not_downloading", {
                  id: j.id,
                  state: j.state,
                }),
              )
            : pl.pause(j, p.paused),
        )
        .map(withoutKeys)
        .andTee(publish),
    swapRelease: ({ params, body: s }) =>
      download(params.id)
        .andThen((j) => pl.swap(j, { release: s.release, force: s.force, reason: "manual" }))
        .map(withoutKeys)
        .andTee(publish),
    reannounce: ({ params }) =>
      download(params.id)
        .andThen((j) =>
          pl
            .downloader(j.client)
            .andThen((d) => (d.reannounce ? d.reannounce(j.clientId) : cannot(d, "find more peers"))),
        )
        .map(() => ({ reannounced: true })),
    addPeer: ({ params, body: p }) =>
      download(params.id)
        .andThen((j) =>
          pl
            .downloader(j.client)
            .andThen((d) => (d.addPeer ? d.addPeer(j.clientId, p.addr) : cannot(d, "be handed a peer"))),
        )
        .map((added) => ({ added })),
    enrichDownload: ({ params }) =>
      download(params.id)
        .andThen((j) => lift(listEnrichments(db, { downloadId: j.id, state: "pending" })))
        .andThen(pl.enrich)
        .andTee(publish),
    processAll: () =>
      pl
        .processAll()
        .map((all) => all.map(withoutKeys))
        .andTee(publish),
  };
};

// Hooks and the builtin engine's RPC are not JSON operations of the API.
export const downloadRoutes = (ctx: Ctx, afterHook?: () => void) => {
  const { pl, guard, respond, health } = ctx;
  // POST /hooks/<client>/<torrent-id>/<downloaded|seeded>: a nudge from a
  // client hook script. Nothing in it is trusted; the pipeline re-reads the
  // client over RPC.
  const hook = (req: BunRequest<"/hooks/:client/:torrent/:event">, server: Bun.Server<unknown>) => {
    const [client, torrent, event] = [req.params.client, req.params.torrent, req.params.event].map(decodeURIComponent);
    const from = server.requestIP(req)?.address;
    if (!client || !torrent || !event || !isHookEvent(event)) {
      log.warn("hook rejected: expected /hooks/<client>/<id>/<downloaded|seeded>", { path: urlOf(req).pathname, from });
      return new Response("bad hook", { status: 400 });
    }
    annotate({ "skoop.client": client, "skoop.torrent": torrent, "skoop.hook": event });
    log.debug("hook", { client, torrent, event, from });
    return pl.onHook(client, torrent, event).match(
      (matched) => {
        annotate({ "skoop.download": matched?.id });
        health({
          hooks: health().hooks + 1,
          lastHook: { at: Temporal.Now.instant().toString(), client, torrent, event, download: matched?.id },
        });
        // A matched hook shows up as its `hook.*` event; only the miss needs a line.
        if (!matched) log.warn("hook ignored: no download for this torrent", { client, torrent, event, from });
        afterHook?.();
        return Response.json({ download: matched ? withoutKeys(matched) : null });
      },
      (f) => {
        afterHook?.();
        // Plain text for the hook script's own log; the request wrapper logs the cause.
        const res = new Response(`${f.scope}: ${f.message}`, { status: 500 });
        failures.set(res, f);
        return res;
      },
    );
  };
  return {
    "/hooks/:client/:torrent/:event": { POST: hook },
    // The builtin torrent engine lives in this process; other processes'
    // `builtin` adapter is a client of these routes.
    "/api/client/torrents": {
      GET: guard("torrents", () => respond(pl.downloader("builtin").andThen((d) => d.list()))),
      POST: guard("torrents", (req: Request) =>
        respond(
          body(req, ClientAdd).andThen((b) =>
            pl.downloader("builtin").andThen((d) => d.add(b.release, b).map((clientId) => ({ clientId }))),
          ),
        ),
      ),
      PATCH: guard("torrents", (req: Request) =>
        respond(
          body(req, ClientRenamed).andThen((b) =>
            pl
              .downloader("builtin")
              .andThen((d) => d.renamed?.(b.moves) ?? okAsync(undefined))
              .map(() => ({ renamed: true })),
          ),
        ),
      ),
    },
    "/api/client/torrents/:id": {
      DELETE: guard("torrents", (req: BunRequest<"/api/client/torrents/:id">) =>
        respond(
          pl
            .downloader("builtin")
            .andThen((d) => d.remove(decodeURIComponent(req.params.id), !urlOf(req).searchParams.has("keepFiles")))
            .map(() => ({ removed: true })),
        ),
      ),
    },
  };
};
