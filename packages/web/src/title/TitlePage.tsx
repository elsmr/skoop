import { present } from "@skoop/std/result";
import { Download, Pause, Play, RotateCcw, Rss } from "lucide-react";
import * as m from "motion/react-m";
import { m as msg } from "@/paraglide/messages";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";
import { useShallow } from "zustand/react/shallow";
import { useAudioLanguages, useLanguages, useMe, usePrefs } from "@/prefs";
import { Ratings } from "@/shared/Marks";
import { Poster, posterId } from "@/shared/Poster";
import { Button } from "@/shared/ui/button";
import { useFetched, useTasks } from "@/shared/hooks";
import { Skeleton } from "@/shared/ui/skeleton";
import { BackButton, useEscape } from "@/shared/ui/screen";
import { DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@/shared/ui/dropdown-menu";
import { cap, date, lastAired, list, runtime, size, some, years } from "@/shared/format";
import { language } from "@/shared/languages";
import { isActive, today } from "@/library/model";
import { defaultAudio, uniq } from "@/player/labels";
import { defaultSub } from "@/player/subtitles";
import type { PlayOpts } from "@/routes";
import type { Follow, DownloadRow, SubsSummary, ImdbId, AddRequest, MediaFile } from "@skoop/contract";
import { ArrivalLine, arrivedShare, arrivingPlays } from "./Arrival";
import { scopeWords } from "./AutoDialog";
import { type Pick, PLAY, ReleasePicker } from "./ReleasePicker";
import { MoreMenu } from "./MoreMenu";
import { Facts } from "./Facts";
import { health, Health } from "./Health";
import { NextUp } from "./NextUp";
import { openPlayNow, PlayButton, type PlayOption, playNow, playOptions, Split } from "./play";
import { reportAdd } from "./report";
import { Seasons } from "./Seasons";
import { useTitle } from "./useTitle";
import type { Seed } from "./seed";
import { AudioPick, type Picks, SubPick } from "./Tracks";
import { refreshWatch, useWatch, markWatch, reportWatch } from "@/api/watch";
import { useLive } from "@/api/status";
import { items } from "@/api/items";
import { downloads } from "@/api/downloads";
import { follows } from "@/api/follows";
import { playback as playbackSetting } from "@/api/settings";
import { mediaUrl } from "@/api/streams";

type Props = {
  imdbId: ImdbId;
  seed?: Seed;
  // The library card is already on screen, so the poster can fly from it.
  fromCard?: boolean;
  // The library's subtitle tally for this title, when it is in the library.
  subs?: SubsSummary;
  // With a cast device in `o.on`, the player opens as that TV's remote.
  onPlay: (file: MediaFile, o?: PlayOpts) => void;
  onClose: () => void;
};

const Row = ({ label, children }: { label: string; children: React.ReactNode }) =>
  children ? (
    <div className="text-sm leading-snug">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{children}</dd>
    </div>
  ) : null;

const enter = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0 },
} as const;

export const TitlePage = ({ imdbId, seed, fromCard, subs, onPlay, onClose }: Props) => {
  const [, navigate] = useLocation();
  const snap = useLive((l) => l.snapshot);
  const cast = useLive((l) => l.cast);
  const watch = useWatch((s) => s.watch);
  const { player, customPlayer } = usePrefs(useShallow((p) => ({ player: p.player, customPlayer: p.customPlayer })));
  // Rating sources to show; unset = all.
  const ratings = useMe((s) => s.me?.ratings);
  const languages = useLanguages();
  const audioLanguages = useAudioLanguages();
  // Latched: a card that mounts later (library loading under a direct load)
  // must not take the shared poster over and hide this one.
  const [shared] = useState(fromCard);
  const { detail, links, files, reload: load, reloadFiles } = useTitle(imdbId);
  const [busy, run] = useTasks<string>();
  const [profile, setProfile] = useState<string | undefined>(undefined);
  // Tracks chosen on this page, for the file they were chosen on.
  const [picked, setPicked] = useState<({ key: string } & Picks) | undefined>(undefined);
  // The want the release picker is open on; unset while closed.
  const [choosing, setChoosing] = useState<{ season?: number; episode?: number }>();
  const [playback] = useFetched(() => playbackSetting.get());
  const streams = playback?.streamWhileDownloading === true;

  useEscape(onClose);

  const item = detail?.item;
  const kind = item?.kind ?? seed?.kind ?? "movie";
  const title = item?.title ?? seed?.title ?? "";
  const year = item ? years(item, lastAired(detail)) : seed?.year;
  const jobs: DownloadRow[] = (snap?.downloads ?? []).filter((j) => j.imdbId === imdbId);
  const followed: Follow[] = (snap?.follows ?? []).filter((f) => f.imdbId === imdbId);
  const follow = followed.find((f) => f.state !== "done") ?? followed[0];
  const active = jobs.some(isActive);
  const owned = detail?.owned ?? false;
  const chosenProfile = profile ?? detail?.profiles.default;
  const profileLabel = detail?.profiles.options.find((o) => o.id === chosenProfile)?.label ?? chosenProfile;
  // Aired, not on disk, not on its way: what "Download missing" would fetch.
  const missing =
    detail?.seasons
      .flatMap((s) => s.episodes)
      .filter((e) => !e.owned && !e.active && e.aired !== undefined && e.aired <= today()).length ?? 0;
  // A file still downloading is listed, but offered for play only once the
  // daemon says its first seconds are here. Until then the list is asked
  // again now and then, and once more when the downloads end: the import.
  const playable = files?.filter((f) => !f.downloading || f.downloading.ready);
  const downloading = jobs.filter((j) => j.state === "downloading").length;
  useEffect(() => {
    if (!downloading) return;
    const t = setInterval(reloadFiles, 5_000);
    return () => {
      clearInterval(t);
      reloadFiles();
    };
  }, [downloading, reloadFiles]);
  // Where this user left off; else the movie, or the first episode on disk
  // (keys sort as S01E02 strings).
  const marks = watch?.rows.filter((r) => r.imdbId === imdbId) ?? [];
  const target =
    playable?.find((f) => f.key === watch?.next[imdbId]) ??
    (playable ?? []).toSorted((a, b) => a.key.localeCompare(b.key))[0];
  const partway = marks.find((r) => r.key === target?.key && !r.watched && r.position > 0);
  const chosen: Picks = picked && picked.key === target?.key ? { audio: picked.audio, sub: picked.sub } : {};
  const picks = target
    ? {
        audio: chosen.audio ?? defaultAudio(target, audioLanguages),
        sub: chosen.sub === undefined ? defaultSub(target, languages) : (chosen.sub ?? undefined),
      }
    : undefined;
  const pick = (p: Picks) => target && setPicked({ key: target.key, ...chosen, ...p });
  const play = playOptions({
    player,
    customPlayer,
    links: links ?? [],
    devices: cast?.devices ?? [],
    file: target ? { imdbId, key: target.key } : undefined,
    partway: partway !== undefined,
    open: (castTo) => target && onPlay(target, { on: castTo, ...chosen }),
  });
  const mark = async (key: string, watched: boolean) => {
    await reportWatch(imdbId, key, { watched }).orTee((f) => toast.error(f.message));
    refreshWatch();
  };
  // Every file on disk, or one season's; the daemon picks the keys.
  const markAll = async (watched: boolean, season?: number) => {
    await markWatch(imdbId, { watched, season }).orTee((f) => toast.error(f.message));
    refreshWatch();
  };
  const watchedKeys = new Set(marks.filter((r) => r.watched).map((r) => r.key));
  // Unwatched is the offer only once nothing is left to watch.
  const allWatched = (files?.length ?? 0) > 0 && (files ?? []).every((f) => watchedKeys.has(f.key));
  const first = play[0];
  // Series play from the Next up card; the header keeps Play only when there
  // is no file to build that card from.
  const nextEp =
    kind === "series" && target
      ? detail?.seasons.flatMap((s) => s.episodes).find((e) => e.key === target.key)
      : undefined;
  const episodePlay = (key: string): PlayOption[] => {
    const f = playable?.find((x) => x.key === key);
    return f
      ? playOptions({
          player,
          customPlayer,
          links: [],
          devices: cast?.devices ?? [],
          file: { imdbId, key },
          partway: marks.some((r) => r.key === key && !r.watched && r.position > 0),
          open: (castTo) => onPlay(f, { on: castTo }),
        })
      : [];
  };
  const removeEpisode = async (key: string) => {
    await items.removeEpisode(imdbId, key).match(
      (d) => toast(msg.deleted({ name: key }), { description: msg.files_count({ count: d.removed.length }) }),
      (f) => toast.error(f.message),
    );
    load();
  };
  const notOut =
    kind === "movie" &&
    follow?.releasableAt !== null &&
    follow?.releasableAt !== undefined &&
    follow.releasableAt > today();
  const add = (r: Omit<AddRequest, "imdbId">, key = "add") =>
    run(
      key,
      () => downloads.add({ imdbId, quality: chosenProfile, ...r }),
      (added) => {
        reportAdd(added, navigate);
        setChoosing(undefined);
        load();
      },
    );
  const startPlayNow = (p?: Pick) => {
    if (!detail) return;
    const { request, key } = playNow(detail, p);
    void run(
      p ? PLAY + p.release : "play",
      () => downloads.add({ quality: chosenProfile, ...request }),
      (added) => {
        reportAdd(added, navigate);
        setChoosing(undefined);
        if (!openPlayNow(added, imdbId, key, navigate)) load();
      },
    );
  };

  const remove = async () => {
    await items.remove(imdbId).match(
      (d) =>
        toast(msg.deleted({ name: title }), {
          description: uniq([
            d.folders.length ? msg.folder_removed({ count: d.folders.length }) : msg.no_folder(),
            d.abandoned ? msg.downloads_stopped({ count: d.abandoned }) : undefined,
          ]).join(" · "),
        }),
      (f) => toast.error(f.message),
    );
    load();
  };

  const startAuto = async (scope: string) => {
    await follows.add({ imdbId, scope }).match(
      () => toast.success(msg.auto_download_on(), { description: cap(scopeWords(scope)) }),
      (f) => toast.error(f.message),
    );
  };
  const setAuto = async (state: Follow["state"]) => {
    if (!follow) return;
    await follows.set(follow.id, state).orTee((f) => toast.error(f.message));
  };
  const stopAuto = async () => {
    if (!follow) return;
    await follows.remove(follow.id).match(
      () => toast(msg.auto_download_off()),
      (f) => toast.error(f.message),
    );
  };

  // Picking a quality keeps the menu open: the download is the next click.
  const profileMenu = (
    <>
      <DropdownMenuLabel>{msg.quality_profile()}</DropdownMenuLabel>
      <DropdownMenuRadioGroup value={chosenProfile} onValueChange={setProfile}>
        {detail?.profiles.options.map((o) => (
          <DropdownMenuRadioItem key={o.id} value={o.id} onSelect={(e) => e.preventDefault()}>
            {o.label}
            {o.id === detail.profiles.default && (
              <span className="ml-auto text-xs text-muted-foreground">{msg.default_profile()}</span>
            )}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </>
  );
  const secondary = first ? "secondary" : "default";
  const grabLabel = kind === "movie" ? (active ? msg.downloading() : msg.download()) : msg.download_missing();
  const grab = (kind === "movie" && !owned && !notOut) || (kind === "series" && missing > 0);
  const subLangs = target ? uniq(target.subtitles.map((s) => language(s.lang) ?? s.title)) : [];
  // The first day it was out anywhere.
  const released = present([
    item?.released?.theatrical,
    item?.released?.digital,
    item?.released?.physical,
  ]).toSorted()[0];
  const lines =
    owned && files?.length
      ? health({
          item,
          files,
          indexing: (snap?.indexing ?? []).filter((i) => i.imdbId === imdbId),
          pending: (snap?.pending ?? []).filter((p) => p.imdbId === imdbId),
          enrichers: new Set(snap?.enrichers ?? []),
          wanted: snap?.languages ?? [],
          subs,
        })
      : undefined;

  return (
    <>
      <div data-tauri-drag-region="deep" className="macos:px-(--toolbar-inset)">
        <div className="mx-auto max-w-5xl px-4 pt-3 sm:px-6 sm:pt-4 macos:flex macos:h-(--toolbar-h) macos:items-center macos:pt-0">
          <BackButton label={seed?.back ? msg.add() : msg.library()} onClick={onClose} />
        </div>
      </div>
      <main id="main" className="mx-auto max-w-5xl px-4 pb-16 sm:px-6" tabIndex={-1}>
        <div className="mt-4 grid grid-cols-[8rem_minmax(0,1fr)] gap-x-5 gap-y-8 sm:grid-cols-[11rem_minmax(0,1fr)] sm:gap-x-8 md:grid-cols-[13rem_minmax(0,1fr)] md:grid-rows-[auto_1fr]">
          <div>
            <Poster
              imdbId={imdbId}
              title={title}
              src={item?.poster ?? seed?.poster}
              pending={!item && !seed}
              layoutId={shared ? posterId(imdbId) : undefined}
              className="shadow-xl shadow-black/20"
            />
          </div>
          <div className="contents min-w-0 md:block md:col-start-2 md:row-span-2">
            <m.div {...enter} transition={{ duration: 0.3, delay: 0.1 }} className="min-w-0">
              <h1 className="text-2xl leading-tight font-semibold tracking-tight sm:text-3xl">
                {title} {year && <span className="font-normal text-muted-foreground">({year})</span>}
              </h1>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <span>{kind === "series" ? msg.series() : msg.movie()}</span>
                {item?.runtimeMin && (
                  <>
                    <span aria-hidden>·</span>
                    <span>{runtime(item.runtimeMin)}</span>
                  </>
                )}
                {item?.genres && item.genres.length > 0 && (
                  <>
                    <span aria-hidden>·</span>
                    <span>{list(item.genres)}</span>
                  </>
                )}
              </div>
              {item && <Ratings item={item} show={ratings} className="mt-3" />}

              <div className="mt-5 flex flex-wrap items-center gap-2">
                {!nextEp && <PlayButton play={play} partway={partway} />}
                {!nextEp && partway && first?.id === "builtin" && target && (
                  <Button size="sm" variant="ghost" onClick={() => onPlay(target, { at: 0, ...chosen })}>
                    <RotateCcw className="size-4" /> {msg.from_the_beginning()}
                  </Button>
                )}

                {grab && streams && (
                  <Button
                    size="sm"
                    variant={secondary}
                    disabled={busy !== undefined || !detail}
                    loading={busy === "play"}
                    icon={<Play />}
                    onClick={() => startPlayNow()}
                  >
                    {msg.play_now()}
                  </Button>
                )}
                {grab && (
                  <Split
                    label={msg.quality_profile()}
                    hint={profileLabel}
                    variant={secondary}
                    main={
                      <Button
                        size="sm"
                        variant={secondary}
                        className="rounded-r-none"
                        disabled={busy !== undefined || (kind === "movie" && active)}
                        loading={busy === "add"}
                        icon={<Download />}
                        onClick={() => void add({})}
                      >
                        {grabLabel}
                      </Button>
                    }
                    menu={profileMenu}
                  />
                )}
                {grab && kind === "movie" && (
                  <Button size="sm" variant="ghost" disabled={active} onClick={() => setChoosing({})}>
                    {msg.choose_release()}
                  </Button>
                )}

                {kind === "movie" && !follow && !owned && notOut && (
                  <Button size="sm" variant={first ? "secondary" : "default"} onClick={() => void startAuto("*")}>
                    <Rss className="size-4" /> {msg.download_when_available()}
                  </Button>
                )}

                <MoreMenu
                  kind={kind}
                  title={title}
                  seasons={detail?.seasons.map((s) => s.season) ?? []}
                  watched={
                    owned && watch !== undefined
                      ? {
                          all: allWatched,
                          toggle: () => void (kind === "movie" ? mark("movie", !allWatched) : markAll(!allWatched)),
                        }
                      : undefined
                  }
                  replace={
                    kind === "movie" && owned
                      ? {
                          run: () => setChoosing({}),
                          file: target && {
                            href: mediaUrl.file(imdbId, target.key, { download: true }),
                            size: target.size,
                          },
                        }
                      : undefined
                  }
                  follow={follow}
                  onFollow={
                    !follow && (kind === "series" || (!owned && !notOut)) ? (scope) => void startAuto(scope) : undefined
                  }
                  onSetFollow={(state) => void setAuto(state)}
                  onStopFollow={() => void stopAuto()}
                  remove={owned || active ? { active, run: () => void remove() } : undefined}
                />
              </div>
              {!nextEp && target?.downloading && (
                <p className="mt-2.5 flex items-center gap-2 text-xs text-muted-foreground">
                  <ArrivalLine share={arrivedShare(target)} ready className="relative w-16 rounded-full" />
                  {arrivingPlays(arrivedShare(target))}
                </p>
              )}
              {links === undefined && owned && (
                <div className="sr-only" aria-live="polite">
                  {msg.looking_up_players()}
                </div>
              )}
              {follow && (
                <p className="mt-3 flex items-center gap-1.5 text-sm text-muted-foreground">
                  {follow.state === "active" ? (
                    <Rss className="size-3.5 text-success" />
                  ) : (
                    <Pause className="size-3.5" />
                  )}
                  {follow.state === "active"
                    ? msg.auto_downloading({ scope: scopeWords(follow.scope) })
                    : follow.state === "paused"
                      ? msg.auto_download_paused({ scope: scopeWords(follow.scope) })
                      : msg.auto_download_finished()}
                </p>
              )}
              {notOut && follow && (
                <p className="mt-1 text-sm text-muted-foreground">
                  {msg.not_out_yet({ date: follow.releasableAt ? date(follow.releasableAt) : "" })}
                </p>
              )}
              {kind === "movie" && target && <Facts f={target} subs={subLangs} />}
            </m.div>

            <div className="col-span-2 md:mt-8">
              <m.div {...enter} transition={{ duration: 0.3, delay: 0.18 }} className="space-y-6">
                {nextEp && target && picks && (
                  <NextUp
                    imdbId={imdbId}
                    ep={nextEp}
                    file={target}
                    play={play}
                    mark={marks.find((r) => r.key === target.key)}
                    languages={languages}
                    picks={picks}
                    onPick={pick}
                    onRestart={() => onPlay(target, { at: 0, ...chosen })}
                    onMark={watch ? (w) => void mark(target.key, w) : undefined}
                    onDelete={() => void removeEpisode(target.key)}
                  />
                )}
                {item ? (
                  (item.tagline || item.overview) && (
                    <div className="max-w-prose space-y-2">
                      {item.tagline && <p className="text-base font-medium">{item.tagline}</p>}
                      {item.overview && (
                        <p className="text-[15px] leading-relaxed text-foreground/85">{item.overview}</p>
                      )}
                    </div>
                  )
                ) : (
                  <Skeleton className="h-20" />
                )}
              </m.div>

              {kind === "series" && (
                <m.div {...enter} transition={{ duration: 0.3, delay: 0.22 }} className="mt-8">
                  {detail ? (
                    <Seasons
                      imdbId={imdbId}
                      seasons={detail.seasons}
                      downloads={jobs}
                      follows={followed}
                      busy={busy}
                      onAdd={(r, key) => void add(r, key)}
                      onChoose={setChoosing}
                      onChanged={load}
                      marks={marks}
                      onMark={(key, watched) => void mark(key, watched)}
                      onMarkSeason={(season, watched) => void markAll(watched, season)}
                      players={episodePlay}
                      next={nextEp?.key}
                    />
                  ) : (
                    <div className="space-y-3">
                      {Array.from({ length: 4 }, (_, i) => (
                        <Skeleton key={i} className="h-14" />
                      ))}
                    </div>
                  )}
                </m.div>
              )}

              {lines && (
                <m.div {...enter} transition={{ duration: 0.3, delay: 0.26 }} className="mt-10">
                  <Health lines={lines} />
                </m.div>
              )}
            </div>
          </div>

          <m.dl
            {...enter}
            transition={{ duration: 0.3, delay: 0.18 }}
            className="col-span-2 grid grid-cols-2 gap-4 sm:grid-cols-3 md:col-span-1 md:col-start-1 md:grid-cols-1 md:gap-3"
          >
            <Row label={msg.cast()}>{item?.cast && some(item.cast, 6)}</Row>
            <Row label={msg.language()}>{language(item?.language)}</Row>
            {kind === "movie" && <Row label={msg.released()}>{released && date(released)}</Row>}
            {kind === "movie" && target && picks && (
              <>
                {target.audio.length > 0 && (
                  <Row label={msg.audio()}>
                    <AudioPick file={target} audio={picks.audio} onPick={(audio) => pick({ audio })} />
                  </Row>
                )}
                {target.subtitles.length > 0 && (
                  <Row label={msg.subtitles()}>
                    <SubPick
                      file={target}
                      languages={languages}
                      sub={picks.sub}
                      onPick={(sub) => pick({ sub: sub ?? null })}
                    />
                  </Row>
                )}
                <Row label={msg.file()}>
                  {uniq([target.container.toUpperCase(), size(target.size) || undefined]).join(" · ")}
                </Row>
              </>
            )}
          </m.dl>
        </div>
      </main>
      {choosing && detail && (
        <ReleasePicker
          detail={detail}
          want={{ imdbId, ...choosing }}
          profile={chosenProfile}
          busy={busy}
          onPick={(p) =>
            void add(
              {
                release: p.release,
                replace: true,
                quality: p.quality,
                seasons: p.season === undefined ? undefined : [p.season],
                episode: p.episode,
                force: p.force,
              },
              p.release,
            )
          }
          onPlay={streams ? startPlayNow : undefined}
          onClose={() => setChoosing(undefined)}
        />
      )}
    </>
  );
};
