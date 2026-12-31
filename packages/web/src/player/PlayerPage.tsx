import { useEffect, useEffectEvent, useState } from "react";
import { useLocation } from "wouter";
import { Button } from "@skoop/ui";
import { useFetched } from "@/shared/hooks";
import { byAiring, lastAired, ownTitle, shortKey } from "@/shared/format";
import { m as msg } from "@/paraglide/messages";
import { Player } from "@/player/Player";
import { Preparing } from "@/player/Overlays";
import { desktop } from "@/player/native";
import type { PopOut } from "@/player/useChrome";
import { useAudioLanguages, useLanguages, usePrefs } from "@/prefs";
import type { MediaFile, PlayLink } from "@skoop/contract";
import { useLive } from "@/api/status";
import { useIsStarting } from "@/activity/starting";
import { titlePath } from "@/routes";
import { arrival } from "@/player/EpisodesPanel";
import { arrived, diskMoments, liveSeasons } from "@/title/live";
import { brings } from "@/title/play";
import { useWatch } from "@/api/watch";
import { items } from "@/api/items";

// The /title/:imdbId/play/:key route: finds the file behind the key, then
// hands it to the player. `start` comes from ?t=, written back through
// `onProgress` so a reload resumes. The sheet hands over the file it already
// listed through history.state, so the first render can mount <video>;
// without it (a fresh load) the files are fetched.
const isFile = (s: unknown, key: string): s is MediaFile => {
  if (typeof s !== "object" || s === null) return false;
  const o: Record<string, unknown> = { ...s };
  return (
    o.key === key &&
    typeof o.name === "string" &&
    typeof o.container === "string" &&
    typeof o.size === "number" &&
    typeof o.probed === "boolean" &&
    Array.isArray(o.audio) &&
    Array.isArray(o.subtitles)
  );
};

export const PlayerPage = ({
  imdbId,
  fileKey,
  hint,
  audio,
  sub,
  start,
  onProgress,
  onClose,
  mini,
  onExpand,
  onDismiss,
  onPip,
  popOut,
  onPlay,
  castTo,
}: {
  imdbId: string;
  fileKey: string;
  // The file already in hand, when the opener could not put it in history.state.
  hint?: MediaFile;
  // See Player: the corner, and the way in and out of it.
  mini?: boolean;
  onExpand?: () => void;
  onDismiss?: () => void;
  onPip?: (on: boolean) => void;
  popOut?: PopOut;
  // Another file of the same title; `on` is the Cast device this one plays on.
  onPlay: (file: MediaFile, on?: string) => void;
  // From ?a= and ?s=, when the title page picked tracks.
  audio?: number;
  sub?: string | null;
  // From ?t=; without it the daemon's saved position, once `watch` has loaded.
  start?: number;
  onProgress: (seconds: number) => void;
  onClose: () => void;
  castTo?: string;
}) => {
  const languages = useLanguages();
  const audioLanguages = useAudioLanguages();
  const keep = usePrefs((p) => p.miniPlayer ?? false) && !desktop();
  const cast = useLive((l) => l.cast);
  const watch = useWatch((s) => s.watch);
  // The daemon's indexing rows, for the preparing screen's progress.
  const indexing = useLive((l) => l.snapshot?.indexing);
  const [detail] = useFetched(() => items.get(imdbId));
  const [files, setFiles] = useState<MediaFile[] | undefined>(() => {
    const hinted: unknown = hint ?? window.history.state;
    return isFile(hinted, fileKey) ? [hinted] : undefined;
  });
  const [links, setLinks] = useState<PlayLink[] | undefined>(undefined);
  useEffect(() => {
    void items.play(imdbId).unwrapOr([]).then(setLinks);
  }, [imdbId]);
  // A fresh file object would re-attach the source and restart playback, so
  // the hinted file stays as it is; the full list is only for what comes next.
  // It is read again whenever something of the title lands on disk, which may be
  // the next episode.
  const [all, setAll] = useState<MediaFile[]>([]);
  const snap = useLive((l) => l.snapshot);
  const moments = diskMoments(snap, all, imdbId);
  useEffect(() => {
    void items.files(imdbId).match(
      (fs) => {
        setAll(fs);
        setFiles((prev) => prev ?? fs);
      },
      () => setFiles((prev) => prev ?? []),
    );
  }, [imdbId, moments]);
  const file = files?.find((f) => f.key === fileKey);
  const row = file && indexing?.find((x) => x.imdbId === imdbId && x.name === file.name);
  // Once indexing was asked for, every pushed snapshot without a row for this
  // file may mean it is done: read the files again. Absence, not a pending row
  // going away, because a fast index can start and settle between two pushes.
  // The player remounts when the file flips to playable and plays.
  const [awaiting, setAwaiting] = useState(false);
  useEffect(() => {
    if (!awaiting || file?.indexed || row) return;
    void items.files(imdbId).map(setFiles);
  }, [awaiting, file?.indexed, row, indexing, imdbId]);
  // A file still downloading has no indexing row, and nothing is pushed when
  // its first seconds arrive: ask until they have.
  const playable = file !== undefined && file.indexed && (file.downloading?.ready ?? true);
  const downloading = file?.downloading !== undefined;
  useEffect(() => {
    if (!awaiting || playable || !downloading) return;
    const t = setInterval(() => void items.files(imdbId).map(setFiles), 1_500);
    return () => clearInterval(t);
  }, [awaiting, playable, downloading, imdbId]);
  // Play now opens the player before the download has its metadata, so
  // before the file is listed: while a client that plays it in flight
  // downloads it, ask until it is.
  const inFlight = useLive((l) =>
    l.snapshot?.downloads.some((j) => j.state === "downloading" && j.stream === true && brings(j, imdbId, fileKey)),
  );
  const unlisted = files !== undefined && !file && inFlight === true;
  useEffect(() => {
    if (!unlisted) return;
    const t = setInterval(() => void items.files(imdbId).map(setFiles), 1_500);
    return () => clearInterval(t);
  }, [unlisted, imdbId]);
  const onIndex = () => {
    setAwaiting(true);
    void items.index(imdbId, fileKey);
  };
  const ep = detail?.seasons.flatMap((s) => s.episodes).find((e) => e.key === fileKey);
  // There is nothing to keep in the corner before there is a file.
  const dismiss = useEffectEvent(() => onDismiss?.());
  const empty = mini === true && !file;
  useEffect(() => {
    if (empty) dismiss();
  }, [empty]);
  const [, navigate] = useLocation();
  const toTitle = () => navigate(titlePath(imdbId));
  const starting = useIsStarting(imdbId) && !file;
  if (starting || unlisted)
    return (
      <main className="absolute inset-0 grid place-items-center bg-scrim text-scrim-foreground">
        <div className="flex flex-col items-center">
          <Preparing starting={starting} unlisted />
          <Button variant="secondary" size="sm" onClick={toTitle}>
            {msg.back_to_the_title()}
          </Button>
        </div>
      </main>
    );
  if (files && !file)
    return (
      <main className="absolute inset-0 grid place-items-center bg-scrim p-8 text-center text-scrim-foreground">
        <div className="space-y-4">
          <p className="text-scrim-foreground/80">
            {detail
              ? msg.nothing_to_play_for_of({ key: shortKey(fileKey), title: detail.item.title })
              : msg.nothing_to_play_for({ key: shortKey(fileKey) })}
          </p>
          <Button variant="secondary" size="sm" onClick={toTitle}>
            {msg.back_to_the_title()}
          </Button>
        </div>
      </main>
    );
  if (!file || (start === undefined && watch === undefined))
    return <main className="absolute inset-0 bg-scrim" aria-busy />;
  // The file in hand is as it was when it opened; how far it has come since is in the snapshot.
  const arriving = file.downloading !== undefined && all.find((f) => f.key === fileKey)?.downloading !== undefined;
  const share = snap && arrived(snap.downloads, imdbId).get(fileKey);
  const progress = arriving ? (share ?? (file.downloading?.downloaded ?? 0) / file.size) : undefined;
  const saved = watch?.rows.find((r) => r.imdbId === imdbId && r.key === fileKey)?.position;
  const seasons = detail && detail.item.kind === "series" ? liveSeasons(detail.seasons, snap?.downloads, imdbId) : [];
  const episodes = seasons.flatMap((s) => s.episodes);
  // One still downloading plays once its index and first seconds are here.
  const ready = all.filter((f) => f.downloading?.ready ?? true);
  // The next on disk, whatever is missing between.
  const after = ready.filter((f) => byAiring(f.key, fileKey) > 0).toSorted((a, b) => byAiring(a.key, b.key))[0];
  const coming = episodes.find((e) => e.key === after?.key);
  const next = after && {
    seasonLeft: ready.filter((f) => f.key > fileKey && f.key.slice(0, 3) === fileKey.slice(0, 3)).length,
    play: (on?: string) => onPlay(after, on),
    name: coming ? `${coming.episode}. ${coming.title ?? msg.untitled()}` : shortKey(after.key),
    still: coming?.still,
    note: coming && arrival(coming),
  };
  return (
    <Player
      key={String(playable)}
      imdbId={imdbId}
      title={detail?.item.title ?? ""}
      label={fileKey === "movie" ? undefined : [shortKey(fileKey), ownTitle(ep?.title)].filter(Boolean).join(" · ")}
      item={detail?.item}
      lastAired={lastAired(detail)}
      file={file}
      links={links}
      languages={languages}
      audioLanguages={audioLanguages}
      audio={audio}
      sub={sub}
      start={start ?? saved}
      onProgress={onProgress}
      onClose={onClose}
      mini={mini}
      onExpand={onExpand}
      onDismiss={onDismiss}
      onPip={onPip}
      popOut={popOut}
      keep={keep}
      nextUp={next}
      seasons={seasons}
      marks={watch?.rows.filter((r) => r.imdbId === imdbId)}
      playable={(key) => ready.some((f) => f.key === key)}
      onEpisode={(key, on) => {
        const f = ready.find((x) => x.key === key);
        if (f) onPlay(f, on);
      }}
      indexing={row}
      onIndex={onIndex}
      downloading={progress}
      cast={cast}
      castTo={castTo}
    />
  );
};
