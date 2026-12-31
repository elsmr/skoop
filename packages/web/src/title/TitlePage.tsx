import { okAsync } from "@skoop/std/result";
import { useIsPresent, useReducedMotion } from "motion/react";
import * as m from "motion/react-m";
import { m as msg } from "@/paraglide/messages";
import { type ReactNode, type RefObject, useEffect, useRef, useState } from "react";
import {
  toast,
  Button,
  Disclosure,
  DisclosureContent,
  DisclosureTrigger,
  Rating,
  Skeleton,
  useEscape,
  DUR,
  EASE,
  snappy,
  cn,
  ProgressLine,
} from "@skoop/ui";
import { useLocation } from "wouter";
import { useShallow } from "zustand/react/shallow";
import { can } from "@/auth/session";
import { usePrefs } from "@/prefs";
import { useArtColour } from "@/shared/art";
import { posterId } from "@/shared/Poster";
import { Row } from "@/shared/row";
import { undoable, useFetched, useTasks } from "@/shared/hooks";
import { byAiring, cap, date, list, percent, runtime, shortKey, size } from "@/shared/format";
import { language } from "@/shared/languages";
import { decadeOf } from "@/library/filters";
import { cardStatus, hues, isActive, type Title, today } from "@/library/model";
import { taken, TitleCard } from "@/library/TitleCard";
import { uniq } from "@/player/labels";
import type { PlayOpts } from "@/routes";
import type { Follow, DownloadRow, SubsSummary, ImdbId, AddRequest, MediaFile } from "@skoop/contract";
import { AutoDialog, scopeWords } from "./AutoDialog";
import { alike, bandOf, strongest } from "./connections";
import { type Pick, ReleasePicker } from "./ReleasePicker";
import { heroActions } from "./actions";
import { Facts } from "./Facts";
import { health, Health } from "./Health";
import { Conn } from "./Peek";
import { removeTitle } from "./MoreMenu";
import { HeroActions, type PlayOption, playNow, playOptions } from "./play";
import { startDownload, startPlayNow } from "./report";
import { Seasons } from "./Seasons";
import { useTitle } from "./useTitle";
import type { Seed } from "./seed";
import { refreshWatch, useWatch, markWatch, markUndoable, reportWatch } from "@/api/watch";
import { useLive } from "@/api/status";
import { useIsStarting } from "@/activity/starting";
import { follows, unfollowLater } from "@/api/follows";
import { playback as playbackSetting } from "@/api/settings";
import { mediaUrl } from "@/api/streams";

// Reduced motion keeps only short crossfades.
const REDUCED = { duration: DUR.fast };

type Props = {
  imdbId: ImdbId;
  seed?: Seed;
  // The card is on screen, so its art can grow into the hero.
  fromCard?: boolean;
  // Where that card's art is now, when it is on screen to shrink back into.
  cardArt?: () => Landing | undefined;
  // The library's subtitle tally for this title, when it is in the library.
  subs?: SubsSummary;
  // Every title in the library, for what this one shares with them.
  titles: Title[];
  // The app's nav, which stays over the hero.
  nav?: ReactNode;
  // With a cast device in `o.on`, the player opens as that TV's remote.
  onPlay: (file: MediaFile, o?: PlayOpts) => void;
  onClose: () => void;
};

export type Landing = { left: number; top: number; width: number; height: number; borderRadius: string };

// Whether the element still shows `margin` px of itself below the top of the
// viewport; the page scrolls inside a fixed layer, which the viewport clips.
const useInView = (ref: RefObject<Element | null>, margin: number) => {
  const [seen, setSeen] = useState(true);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setSeen(e?.isIntersecting ?? true), {
      rootMargin: `-${margin}px 0px 0px 0px`,
    });
    io.observe(el);
    return () => io.disconnect();
  }, [ref, margin]);
  return seen;
};

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <>
    <dt className="text-faint">{label}</dt>
    <dd className="min-w-0 text-foreground/75">{children}</dd>
  </>
);

const Sep = () => <span className="text-faint">, </span>;

export const TitlePage = ({ imdbId, seed, fromCard, cardArt, subs, titles, nav, onPlay, onClose }: Props) => {
  const [, navigate] = useLocation();
  const snap = useLive((l) => l.snapshot);
  const cast = useLive((l) => l.cast);
  const watch = useWatch((s) => s.watch);
  const { player, customPlayer } = usePrefs(useShallow((p) => ({ player: p.player, customPlayer: p.customPlayer })));
  const { detail, links, files, reload: load, reloadFiles } = useTitle(imdbId);
  const [busy, run] = useTasks<string>();
  const [profile, setProfile] = useState<string | undefined>(undefined);
  // The want the release picker is open on; unset while closed.
  const [choosing, setChoosing] = useState<{ season?: number; episode?: number }>();
  const [following, setFollowing] = useState(false);
  const [playback] = useFetched(() => playbackSetting.get());
  const streams = playback?.streamWhileDownloading === true;
  const manage = can("downloads:write");
  const canFollow = can("follows:write");

  const reduce = useReducedMotion();
  const h1 = useRef<HTMLHeadingElement>(null);
  const hero = useRef<HTMLElement>(null);
  const top = useRef<HTMLDivElement>(null);
  const atTop = useInView(top, 0);
  const heroShows = useInView(hero, 120);
  // Latched both ways: a card that mounts later (the library loading under a
  // direct load) must not take the art over, and a hero once scrolled away
  // closes with a plain fade rather than flying in from above. Reduced motion
  // crossfades both ways.
  const [morph, setMorph] = useState(fromCard === true && !reduce);
  if (morph && !heroShows) setMorph(false);
  // The hero is the only art in flight both ways: it grows out of the card,
  // and on close, even mid-open, shrinks back into it over Home, unclipped,
  // while the rest of the page fades. The card's art stays hidden (index.css,
  // [data-fly]) while the hero is in flight; closing, the page then fades off it.
  const present = useIsPresent();
  const [grown, setGrown] = useState(false);
  const [home, setHome] = useState<Landing | false>();
  const [flown, setFlown] = useState(false);
  if (!present && home === undefined) setHome((morph && cardArt?.()) || false);
  useEffect(() => h1.current?.focus({ preventScroll: true }), []);
  useEscape(onClose);

  const item = detail?.item;
  const self = titles.find((t) => t.imdbId === imdbId);
  const card = self?.item;
  const kind = item?.kind ?? seed?.kind ?? "movie";
  const title = item?.title ?? seed?.title ?? "";
  const year = item?.year ?? seed?.year;
  const art = item?.backdrop ?? seed?.art ?? card?.backdrop ?? card?.thumb;
  const spill = useArtColour(art);
  const [artLoaded, setArtLoaded] = useState(false);
  const jobs: DownloadRow[] = (snap?.downloads ?? []).filter((j) => j.imdbId === imdbId);
  // A follow whose unfollow waits on its toast (follows.ts unfollowLater) already reads as gone.
  const [leaving, setLeaving] = useState<number>();
  const followed: Follow[] = (snap?.follows ?? []).filter((f) => f.imdbId === imdbId && f.id !== leaving);
  const follow = followed.find((f) => f.state !== "done") ?? followed[0];
  const starting = useIsStarting(imdbId);
  const active = jobs.some(isActive);
  const status = self && cardStatus(self);
  const stalled = status?.kind === "download" && status.hold === "stalled";
  const owned = detail?.owned ?? false;
  const chosenProfile = profile ?? detail?.profiles.default;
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
  // Play now shows the player at once, so its chunk has to be here.
  useEffect(() => {
    if (streams) void import("@/player/PlayerPage");
  }, [streams]);
  // Where this user left off; else the movie, or the first episode on disk.
  const marks = watch?.rows.filter((r) => r.imdbId === imdbId) ?? [];
  const target =
    playable?.find((f) => f.key === watch?.next[imdbId]) ??
    (playable ?? []).toSorted((a, b) => byAiring(a.key, b.key))[0];
  const partway = marks.find((r) => r.key === target?.key && !r.watched && r.position > 0);
  const play = playOptions({
    player,
    customPlayer,
    links: links ?? [],
    devices: cast?.devices ?? [],
    file: target ? { imdbId, key: target.key } : undefined,
    partway: partway !== undefined,
    open: (castTo) => target && onPlay(target, { on: castTo }),
  });
  const marked = (name: string, watched: boolean) =>
    watched ? msg.a11y14b_marked_watched({ name }) : msg.a11y14b_marked_unwatched({ name });
  const mark = (key: string, watched: boolean) =>
    undoable(
      marked(key === "movie" ? title : shortKey(key), watched),
      () => markUndoable(imdbId, () => reportWatch(imdbId, key, { watched })),
      { after: refreshWatch },
    );
  // Every file on disk, or one season's; the daemon picks the keys.
  const markAll = (watched: boolean, season?: number) =>
    undoable(
      marked(season === undefined ? title : msg.season_n({ n: season }), watched),
      () => markUndoable(imdbId, () => markWatch(imdbId, { watched, season })),
      { after: refreshWatch },
    );
  const watchedKeys = new Set(marks.filter((r) => r.watched).map((r) => r.key));
  // Unwatched is the offer only once nothing is left to watch.
  const allWatched = (files?.length ?? 0) > 0 && (files ?? []).every((f) => watchedKeys.has(f.key));
  const first = play[0];
  const nextKey = kind === "series" ? target?.key : undefined;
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
  const notOut =
    kind === "movie" &&
    follow?.releasableAt !== null &&
    follow?.releasableAt !== undefined &&
    follow.releasableAt > today();
  const asked = { imdbId, seed: { title, kind, year, art, poster: seed?.poster, back: seed?.back } };
  const add = (r: Omit<AddRequest, "imdbId">, key = "add") => {
    setChoosing(undefined);
    return run(key, () => startDownload(asked, { quality: chosenProfile, ...r }, navigate), load);
  };
  const playIt = (p?: Pick) => {
    if (!detail) return;
    const { request, key } = playNow(detail, p);
    setChoosing(undefined);
    void run("play", () =>
      startPlayNow(asked, key, okAsync({ request: { quality: chosenProfile, ...request }, key }), navigate),
    );
  };

  const remove = async () => {
    await removeTitle(imdbId, title);
    load();
  };

  const startAuto = (scope: string) =>
    undoable(msg.auto_download_on(), () => follows.add({ imdbId, scope }).map((f) => () => follows.remove(f.id)), {
      description: cap(scopeWords(scope)),
    });
  const setAuto = async (state: Follow["state"]) => {
    if (!follow) return;
    await follows.set(follow.id, state).orTee((f) => toast.error(f.message));
  };
  const stopAuto = () => {
    if (!follow) return;
    setLeaving(follow.id);
    const later = unfollowLater(follow.id, (f) => {
      toast.error(f.message);
      setLeaving(undefined);
    });
    toast(msg.auto_download_off(), {
      action: {
        label: msg.a11y14b_undo(),
        onClick: () => {
          later.undo();
          setLeaving(undefined);
        },
      },
      onAutoClose: later.closed,
      onDismiss: later.closed,
    });
  };

  const catalogue = detail !== undefined && !owned && !active && (files?.length ?? 0) === 0;
  const actions = heroActions({
    kind,
    owned,
    starting,
    active,
    stalled,
    missing,
    notOut,
    streams,
    first: first?.id,
    ways: play.length,
    partway: partway !== undefined,
    file: target !== undefined,
    follow: follow?.state,
    watched: watch === undefined ? undefined : allWatched,
    canDownload: manage,
    canFollow,
  });

  const subLangs = target ? uniq(target.subtitles.map((s) => language(s.lang) ?? s.title)) : [];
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

  // What this title shares with the rest of the library.
  const people = item ?? card;
  const genres = item?.genres ?? card?.genres ?? [];
  const imdb = item?.ratings?.imdb ?? card?.ratings?.imdb;
  const band = bandOf(imdb);
  const seasons = detail?.seasons.filter((s) => s.season > 0).length;
  const strong = self && people ? strongest(titles, { ...people, imdbId }) : undefined;
  const also = self && people ? alike(titles, { ...people, imdbId }, new Set(strong?.titles.map((t) => t.imdbId))) : [];
  const conn = { titles, self: imdbId };
  const remaining = partway?.duration ? partway.duration - partway.position : undefined;
  const state = partway?.duration ? (
    <>
      <ProgressLine value={partway.position / partway.duration} className="mr-2.5 inline-block w-44 align-middle" />
      {[
        msg.percent_watched({ percent: percent(partway.position / partway.duration) }),
        remaining !== undefined && remaining > 60
          ? msg.title_left({ time: runtime(Math.round(remaining / 60)) ?? "" })
          : "",
      ]
        .filter(Boolean)
        .join(" · ")}
    </>
  ) : notOut && follow ? (
    msg.not_out_yet({ date: follow.releasableAt ? date(follow.releasableAt) : "" })
  ) : catalogue ? (
    [
      manage ? msg.title_not_in_library() : msg.a11y_not_in_library_viewer(),
      actions.primary === "play-now" ? msg.title_play_now_streams() : "",
    ]
      .filter(Boolean)
      .join(" · ")
  ) : undefined;
  const [h1a, h2a] = hues(imdbId);
  // Until the detail lands there may be a story; once it has, only if it has one.
  const story = !item || Boolean(item.tagline || item.overview);

  return (
    <>
      {title && <title>{msg.a11y_page_title({ page: title })}</title>}
      <div ref={top} aria-hidden className="h-px" />
      {nav && (
        <div
          data-top={atTop || undefined}
          className="contents [&>header]:-mb-(--header-h-compact) [&>header]:glass-header sm:[&>header]:-mb-(--header-h) data-top:[&>header]:bg-transparent! data-top:[&>header]:shadow-none! data-top:[&>header]:[backdrop-filter:none]! data-top:[&>header]:[-webkit-backdrop-filter:none]!"
        >
          {nav}
        </div>
      )}
      <main id="main" className="-mt-px pb-16" tabIndex={-1}>
        <header
          ref={hero}
          style={{ "--art": spill }}
          className="relative flex flex-col md:h-[min(42vw,--spacing(135))] md:min-h-100 md:justify-end"
        >
          {home && <div aria-hidden className="aspect-video md:hidden" />}
          <m.div
            layoutId={morph ? posterId(imdbId) : undefined}
            layoutCrossfade={false}
            data-fly={(present ? morph && !grown : home && !flown) || undefined}
            // Back over in the page's own fade delay (Overlays), so the card shows
            // as the page starts fading off it.
            transition={reduce ? REDUCED : present ? snappy(DUR.page) : { duration: DUR.base, ease: EASE.emphDec }}
            initial={morph ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            onLayoutAnimationStart={() => present && taken()}
            onLayoutAnimationComplete={() => (present ? setGrown(true) : setFlown(true))}
            className="relative aspect-video w-full overflow-hidden md:absolute md:inset-0 md:aspect-auto"
            style={{
              backgroundImage: `linear-gradient(160deg, oklch(0.35 0.06 ${h1a}), oklch(0.18 0.04 ${h2a}))`, // token-exempt: placeholder art, its hues drawn from the title
              ...(home && {
                position: "fixed",
                left: home.left,
                top: home.top,
                width: home.width,
                height: home.height,
                borderRadius: home.borderRadius,
              }),
            }}
          >
            {art && (
              <m.img
                layout
                src={art}
                alt=""
                decoding="async"
                onLoad={() => setArtLoaded(true)}
                initial={false}
                animate={{ opacity: artLoaded ? 1 : 0 }}
                transition={{ duration: DUR.slow, ease: EASE.out }}
                className="absolute inset-0 size-full object-cover"
              />
            )}
            {/* A card has no scrim; the art lands as the card shows it. */}
            <m.div
              aria-hidden
              initial={false}
              animate={{ opacity: home ? 0 : 1 }}
              transition={{ duration: DUR.base, ease: EASE.std }}
              className="title-hero-scrim grain absolute inset-0"
            />
          </m.div>
          {/* The art's colour, around the title and on down the page. */}
          <m.div
            aria-hidden
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: DUR.press, ease: EASE.std } }}
            transition={{ duration: DUR.page, ease: EASE.out }}
            className="title-spill pointer-events-none absolute inset-x-0 top-1/3 -bottom-80"
          />
          <m.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: DUR.press, ease: EASE.std } }}
            transition={reduce ? REDUCED : { duration: DUR.page, ease: EASE.emphDec, delay: DUR.press }}
            className="relative w-full max-w-180 px-4 pb-5 max-md:-mt-6 sm:px-6 lg:px-14 md:pb-8"
          >
            <h1 ref={h1} tabIndex={-1} className="text-display-sm font-semibold outline-none md:text-display">
              {title}
            </h1>
            <div className="mt-2 mb-3.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-meta text-foreground/80">
              {year !== undefined && (
                <Conn c={{ kind: "decade", value: decadeOf(year) }} {...conn}>
                  {year}
                </Conn>
              )}
              {kind === "movie"
                ? item?.runtimeMin !== undefined && <span>{runtime(item.runtimeMin)}</span>
                : seasons !== undefined && seasons > 0 && <span>{msg.n_seasons({ count: seasons })}</span>}
              {genres.length > 0 && (
                <span>
                  {genres.map((g, i) => (
                    <span key={g}>
                      {i > 0 && <Sep />}
                      <Conn c={{ kind: "genre", value: g }} {...conn}>
                        {g}
                      </Conn>
                    </span>
                  ))}
                </span>
              )}
              {imdb !== undefined && (
                <Rating
                  source="imdb"
                  className="font-normal"
                  value={
                    band !== undefined ? (
                      <Conn c={{ kind: "imdb", value: String(band) }} {...conn}>
                        {imdb.toFixed(1)}
                      </Conn>
                    ) : (
                      imdb.toFixed(1)
                    )
                  }
                />
              )}
              {target && <Facts f={target} subs={subLangs} />}
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <HeroActions
                actions={actions}
                kind={kind}
                play={play}
                partway={partway}
                next={nextKey}
                busy={busy}
                ready={detail !== undefined}
                profiles={detail?.profiles}
                profile={chosenProfile}
                onProfile={setProfile}
                file={target && { href: mediaUrl.file(imdbId, target.key, { download: true }), size: target.size }}
                active={active}
                on={{
                  add: () => void add({}),
                  playNow: () => playIt(),
                  notify: () => void startAuto("*"),
                  follow: () => (follow?.state === "paused" ? void setAuto("active") : setFollowing(true)),
                  unfollow: stopAuto,
                  watched: () => void mark("movie", !allWatched),
                  restart: () => target && onPlay(target, { at: 0 }),
                  choose: () => setChoosing({}),
                }}
                more={{
                  kind,
                  title,
                  seasons: detail?.seasons.map((s) => s.season) ?? [],
                  watched:
                    kind === "series" && owned && watch !== undefined
                      ? { all: allWatched, toggle: () => void markAll(!allWatched) }
                      : undefined,
                  follow: canFollow ? follow : undefined,
                  onFollow:
                    canFollow && !follow && kind === "movie" && !owned && !notOut
                      ? (scope) => void startAuto(scope)
                      : undefined,
                  onSetFollow: (s) => void setAuto(s),
                  onStopFollow: stopAuto,
                  remove: manage && (owned || active) ? { active, run: () => void remove() } : undefined,
                }}
              />
            </div>
            {state && <p className="mt-3.5 text-meta text-muted-foreground">{state}</p>}
            {links === undefined && owned && (
              <div className="sr-only" aria-live="polite">
                {msg.looking_up_players()}
              </div>
            )}
          </m.div>
        </header>

        <m.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: DUR.press, ease: EASE.std } }}
          transition={reduce ? REDUCED : { duration: DUR.slow, ease: EASE.std, delay: DUR.press }}
        >
          <section
            className={cn(
              "grid items-start gap-x-16 gap-y-5 px-4 pt-2 pb-3 sm:px-6 lg:px-14",
              story && "md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]",
            )}
          >
            {story && (
              <div className="max-w-155">
                {item ? (
                  <>
                    {item.tagline && (
                      <p className="mb-3 font-serif text-title leading-snug text-foreground/85 italic">
                        “{item.tagline}”
                      </p>
                    )}
                    {item.overview && <p className="text-body leading-relaxed text-foreground/90">{item.overview}</p>}
                  </>
                ) : (
                  <Skeleton className="h-20" />
                )}
              </div>
            )}
            <dl className="grid w-max max-w-full grid-cols-[--spacing(22)_auto] gap-x-4 gap-y-2.5 text-meta">
              {people?.cast && people.cast.length > 0 && (
                <Fact label={msg.title_starring()}>
                  {people.cast.slice(0, 4).map((n, i) => (
                    <span key={n}>
                      {i > 0 && <Sep />}
                      <Conn c={{ kind: "cast", value: n }} count side="right" {...conn}>
                        {n}
                      </Conn>
                    </span>
                  ))}
                </Fact>
              )}
              {people?.directors && people.directors.length > 0 && (
                <Fact label={msg.title_director({ count: people.directors.length })}>
                  {people.directors.map((n, i) => (
                    <span key={n}>
                      {i > 0 && <Sep />}
                      <Conn c={{ kind: "director", value: n }} count side="right" {...conn}>
                        {n}
                      </Conn>
                    </span>
                  ))}
                </Fact>
              )}
              {people?.language && (
                <Fact label={msg.language()}>
                  <Conn c={{ kind: "lang", value: people.language }} side="right" {...conn}>
                    {language(people.language) ?? people.language}
                  </Conn>
                </Fact>
              )}
            </dl>
          </section>

          {kind === "series" && (
            <div className="px-4 pt-7 pb-2 sm:px-6 md:px-9">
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
                  next={nextKey}
                  catalogue={catalogue}
                />
              ) : (
                <div className="space-y-3 md:px-3">
                  {Array.from({ length: 4 }, (_, i) => (
                    <Skeleton key={i} className="h-24" />
                  ))}
                </div>
              )}
            </div>
          )}

          {(strong || also.length > 0) && (
            <div className="space-y-2 px-4 pt-7 sm:px-6 lg:px-14">
              {strong && (
                <Row
                  title={
                    strong.link.kind === "director"
                      ? msg.title_more_from({ name: strong.link.value })
                      : msg.title_more_with({ name: strong.link.value })
                  }
                >
                  {strong.titles.map((t) => (
                    <TitleCard key={t.imdbId} t={t} caption="always" />
                  ))}
                </Row>
              )}
              {also.length > 0 && (
                <Row title={msg.title_also({ genres: list(genres.slice(0, 2)) })}>
                  {also.map((t) => (
                    <TitleCard key={t.imdbId} t={t} caption="always" />
                  ))}
                </Row>
              )}
            </div>
          )}

          {manage && owned && (files?.length ?? 0) > 0 && (
            <Disclosure className="mx-4 mt-5 border-t pt-4 sm:mx-6 md:mx-12">
              <DisclosureTrigger className="text-body font-medium">{msg.title_about_copy()}</DisclosureTrigger>
              <DisclosureContent className="space-y-6 pt-4">
                {kind === "movie" && target && (
                  <dl className="grid grid-cols-[--spacing(35)_minmax(0,1fr)] gap-x-3.5 gap-y-2 text-meta">
                    <Fact label={msg.file()}>
                      {uniq([target.container.toUpperCase(), size(target.size) || undefined]).join(" · ")}
                    </Fact>
                  </dl>
                )}
                {lines && <Health lines={lines} />}
                {kind === "movie" && (
                  <Button size="sm" variant="secondary" disabled={active} onClick={() => setChoosing({})}>
                    {msg.title_choose_version()}
                  </Button>
                )}
              </DisclosureContent>
            </Disclosure>
          )}
        </m.div>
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
          onPlay={streams ? playIt : undefined}
          onClose={() => setChoosing(undefined)}
        />
      )}
      {kind === "series" && canFollow && (
        <AutoDialog
          open={following}
          onOpenChange={setFollowing}
          seasons={detail?.seasons.map((s) => s.season) ?? []}
          onPick={(scope) => {
            setFollowing(false);
            void startAuto(scope);
          }}
        />
      )}
    </>
  );
};
