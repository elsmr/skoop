import type { BunRequest } from "bun";
import {
  invalid,
  isHookEvent,
  type Download,
  AddRequest,
  PauseRequest,
  PeerRequest,
  SwapRequest,
} from "@skoop/contract";
import {
  annotate,
  ClientAdd,
  log,
  CLIENTS,
  type Db,
  getDownload,
  type DownloadView,
  listEnrichments,
  listEvents,
  parseRelease,
} from "@skoop/core";
import type { Caller } from "./oauth";
import type * as T from "@skoop/contract";
import type { Ctx } from "./api";
import { body, failures, idOf, missing, urlOf } from "./http";
import { errAsync, type Failure, lift, okAsync, type RA } from "@skoop/std/result";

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
  const rowOf = ({ download, item, torrent, subs, stream }: DownloadView): T.DownloadRow => {
    const { resolution, source, codec, hdr } = parseRelease(download.release.title);
    return {
      ...download,
      item,
      torrent,
      subs,
      reason: reasonOf(download),
      quality: { resolution, source, codec, hdr },
      stream,
    };
  };
  return rowOf;
};

export const downloadRoutes = (ctx: Ctx, afterHook?: () => void) => {
  const { pl, db, guard, respond, publish, item, health } = ctx;
  const rowOf = rowsOf(db);
  const download = (id: number): RA<Download> =>
    lift(getDownload(db, id)).andThen((j) => (j ? okAsync(j) : errAsync(missing(`no download ${id}`))));
  const downloadDetail = (id: number): RA<T.DownloadDetail> =>
    download(id)
      .andThen((j) => pl.views([j]))
      .andThen((rows) => {
        const [row] = rows;
        return row
          ? lift(listEvents(db, row.download.id)).andThen((events) =>
              swarmOf(row.download, row.torrent).map((swarm) => ({ ...rowOf(row), events, ...swarm })),
            )
          : errAsync(missing(`no download ${id}`));
      });
  // Peers, trackers and what can be asked of them are extra: a client that
  // cannot say leaves them out of the detail.
  type SwarmDetail = Pick<T.DownloadDetail, "swarm" | "reannounce" | "addPeer">;
  const swarmOf = (j: Download, torrent: T.Torrent | undefined): RA<SwarmDetail> => {
    const quiet = <V>(f: Failure, v: V) => {
      log.failure(f);
      return okAsync(v);
    };
    return torrent
      ? pl
          .downloader(j.client)
          .andThen((d) =>
            (d.swarm ? d.swarm(j.clientId).orElse((f) => quiet(f, undefined)) : okAsync(undefined)).map((swarm) => ({
              swarm,
              reannounce: d.reannounce !== undefined,
              addPeer: d.addPeer !== undefined,
            })),
          )
          .orElse((f) => quiet<SwarmDetail>(f, {}))
      : okAsync({});
  };
  const cannot = (d: T.Downloader, what: string) =>
    errAsync(invalid(`its client cannot ${what}`, "client_cannot", { client: d.name }));
  const add = ({ imdbId, ...r }: AddRequest, c: Caller): RA<T.AddResult> =>
    item(imdbId).andThen((i) => pl.request(i, { ...r, by: { via: c.client === CLIENTS.cli.id ? "cli" : "web" } }));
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
        return Response.json({ download: matched ?? null });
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
    "/api/downloads": {
      POST: guard("downloads:write", (req: Request, _srv, caller) =>
        respond(
          body(req, AddRequest)
            .andThen((r) => add(r, caller))
            .andTee(publish),
        ),
      ),
    },
    "/api/downloads/:id": {
      GET: guard("library:read", (req: BunRequest<"/api/downloads/:id">) =>
        respond(lift(idOf(req.params.id)).andThen(downloadDetail)),
      ),
      DELETE: guard("downloads:write", (req: BunRequest<"/api/downloads/:id">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(download)
            .andThen((j) => pl.abandon(j, !urlOf(req).searchParams.has("keepFiles")))
            .andTee(publish),
        ),
      ),
      PATCH: guard("downloads:write", (req: BunRequest<"/api/downloads/:id">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(download)
            .andThen((j) =>
              j.state !== "downloading"
                ? errAsync(
                    invalid(`download ${j.id} is ${j.state}, not downloading`, "download_not_downloading", {
                      id: j.id,
                      state: j.state,
                    }),
                  )
                : body(req, PauseRequest).andThen((p) => pl.pause(j, p.paused)),
            )
            .andTee(publish),
        ),
      ),
    },
    "/api/downloads/:id/swap": {
      POST: guard("downloads:write", (req: BunRequest<"/api/downloads/:id/swap">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(download)
            .andThen((j) =>
              body(req, SwapRequest).andThen((s) =>
                pl.swap(j, { release: s.release, force: s.force, reason: "manual" }),
              ),
            )
            .andTee(publish),
        ),
      ),
    },
    "/api/downloads/:id/reannounce": {
      POST: guard("downloads:write", (req: BunRequest<"/api/downloads/:id/reannounce">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(download)
            .andThen((j) =>
              pl
                .downloader(j.client)
                .andThen((d) => (d.reannounce ? d.reannounce(j.clientId) : cannot(d, "find more peers"))),
            )
            .map(() => ({ reannounced: true })),
        ),
      ),
    },
    // `added` is false when the torrent already knew the peer.
    "/api/downloads/:id/peers": {
      POST: guard("downloads:write", (req: BunRequest<"/api/downloads/:id/peers">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(download)
            .andThen((j) =>
              body(req, PeerRequest).andThen((p) =>
                pl
                  .downloader(j.client)
                  .andThen((d) => (d.addPeer ? d.addPeer(j.clientId, p.addr) : cannot(d, "be handed a peer"))),
              ),
            )
            .map((added) => ({ added })),
        ),
      ),
    },
    "/api/downloads/:id/enrich": {
      POST: guard("downloads:write", (req: BunRequest<"/api/downloads/:id/enrich">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(download)
            .andThen((j) => lift(listEnrichments(db, { downloadId: j.id, state: "pending" })))
            .andThen(pl.enrich)
            .andTee(publish),
        ),
      ),
    },
    "/api/process": { POST: guard("downloads:write", () => respond(pl.processAll().andTee(publish))) },
    // The builtin torrent engine lives in this process; other processes'
    // `builtin` adapter is a client of these three routes.
    "/api/client/torrents": {
      GET: guard("torrents", () => respond(pl.downloader("builtin").andThen((d) => d.list()))),
      POST: guard("torrents", (req: Request) =>
        respond(
          body(req, ClientAdd).andThen((b) =>
            pl.downloader("builtin").andThen((d) => d.add(b.release, b).map((clientId) => ({ clientId }))),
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
