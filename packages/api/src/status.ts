import { basename } from "node:path";
import type { Enrichment, Download } from "@skoop/contract";
import { log, listRuns, runViews, listEnrichments, listFollows, listDownloads } from "@skoop/core";
import type * as T from "@skoop/contract";
import type { Ctx } from "./api";
import { rowsOf } from "./downloads";
import { type Handlers, pageOf } from "./ops";
import { lift, type R, type RA, ResultAsync } from "@skoop/std/result";

export const statusApi = (ctx: Omit<Ctx, "publish">) => {
  const { pl, db, config, guard, sse, essential, health, version } = ctx;
  const { rowsFor } = rowsOf(db);
  // A row starting or settling is the moment a run's numbers change; with
  // nobody watching there is nothing to push.
  const ping = () => sse.size() > 0 && publish();
  pl.watchEnrich({ onStart: ping, onRow: ping });
  const indexing = (rows: Enrichment[]): T.Indexing[] =>
    rows
      .filter((e) => essential.has(e.enricher) && (e.state === "pending" || e.state === "failed"))
      .map((e) => ({
        imdbId: e.imdbId,
        episodeKey: e.episodeKey,
        name: basename(e.path),
        state: e.state === "failed" ? "failed" : "pending",
        ratio: pl.inFlight().get(e.id),
        error: e.lastError ?? undefined,
      }));
  const extras = (rows: Enrichment[]): T.Pending[] =>
    rows
      .filter((e) => !essential.has(e.enricher) && e.state === "pending")
      .map((e) => ({ imdbId: e.imdbId, name: basename(e.path), enricher: e.enricher }));
  // Runs and downloads still going, and those that settled within the week: the
  // web shows nothing older, so the snapshot stops growing with the history.
  const RECENT = Temporal.Duration.from({ hours: 24 * 7 });
  const recentDownloads = (rows: Download[]) => {
    const since = Temporal.Now.instant().subtract(RECENT);
    return rows.filter(
      (download) =>
        download.state === "downloading" ||
        download.state === "imported" ||
        Temporal.Instant.compare(download.updatedAt, since) >= 0,
    );
  };
  const runs = (rows: Enrichment[]): R<T.RunView[]> =>
    listRuns(db).map((all) => {
      const since = Temporal.Now.instant().subtract(RECENT).toString();
      return runViews(all, rows, pl.inFlight(), essential).filter(
        (r) => r.pending + r.waiting > 0 || r.updatedAt >= since,
      );
    });
  const rowsOfDownloads = (downloads: Download[]): RA<T.DownloadRow[]> =>
    pl.views(downloads).andThen((views) => lift(rowsFor(views)));
  const snapshot = (): RA<T.Snapshot> =>
    lift(listDownloads(db))
      .map(recentDownloads)
      .andThen(rowsOfDownloads)
      .andThen((rows) =>
        ResultAsync.combine([lift(listFollows(db)), lift(listEnrichments(db))]).andThen(([follows, enrichments]) =>
          lift(runs(enrichments)).map((views) => ({
            daemon: health(),
            version,
            seedRatio: config.handoff.seed_ratio,
            players: pl.players,
            languages: config.enrich.subtitles.languages,
            sdh: config.enrich.subtitles.sdh,
            enrichers: pl.enrichers.map((e) => e.name),
            follows,
            downloads: rows,
            indexing: indexing(enrichments),
            pending: extras(enrichments),
            runs: views,
          })),
        ),
      );
  // The run as the snapshot will show it, right after it was made.
  const runView = (id: number): RA<T.RunView | undefined> =>
    lift(listEnrichments(db)).andThen((rows) => lift(runs(rows)).map((rs) => rs.find((r) => r.id === id)));
  const publish = () =>
    void snapshot()
      .map((s) => sse.publish("status", s))
      .orTee(log.failure);
  // Torrent and enrichment progress are not events; while a tab is open and
  // something is moving, push a fresh snapshot every few seconds.
  const tick = setInterval(() => {
    if (sse.size() === 0) return;
    if (pl.inFlight().size > 0) return publish();
    listDownloads(db, ["downloading"]).match((downloads) => downloads.length && publish(), log.failure);
  }, 3_000);
  return {
    publish,
    runView,
    close: () => clearInterval(tick),
    handlers: {
      status: snapshot,
      // Only the page asks the clients and reads its events.
      listDownloads: ({ query: { state, ...page } }) =>
        lift(state === undefined ? listDownloads(db).map(recentDownloads) : listDownloads(db, [state])).andThen(
          (downloads) => {
            const { rows, total } = pageOf(downloads, page);
            return rowsOfDownloads(rows).map((cut) => ({ rows: cut, total }));
          },
        ),
    } satisfies Pick<Handlers, "status" | "listDownloads">,
    routes: {
      "/health": () => Response.json(health()),
      "/events": guard(
        "library:read",
        (req: Request, server: Bun.Server<unknown>, caller) => {
          server.timeout(req, 0);
          return sse.handler(req, caller.live);
        },
        { query: true },
      ),
    },
  };
};
