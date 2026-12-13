import { Download, Loader2, Play, Search as SearchIcon } from "lucide-react";
import * as m from "motion/react-m";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Link, useLocation } from "wouter";
import { Poster } from "@/shared/Poster";
import { reportAdd } from "@/title/report";
import { ChooseReleaseIcon, type Pick, PLAY, ReleasePicker } from "@/title/ReleasePicker";
import { playNow, playNowStarted } from "@/title/play";
import { seedOf } from "@/title/seed";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { useFetched, useTasks } from "@/shared/hooks";
import { Screen } from "@/shared/ui/screen";
import { cn } from "@/shared/utils";
import { type Tab } from "@/library/filters";
import { list, runtime, years } from "@/shared/format";
import { m as msg } from "@/paraglide/messages";
import { addPath, playPath, titlePath } from "@/routes";
import type { AddRequest, ItemDetail, SearchHit } from "@skoop/contract";
import { items } from "@/api/items";
import { downloads } from "@/api/downloads";
import { playback as playbackSetting } from "@/api/settings";

type Props = { q: string; kind: Tab; onClose: () => void };

const KINDS: { id: Tab; label: () => string }[] = [
  { id: "all", label: msg.all },
  { id: "movie", label: msg.movies },
  { id: "series", label: msg.series },
];

const meta = (h: SearchHit) =>
  [
    h.kind === "series" ? msg.series() : msg.movie(),
    h.kind === "series" && h.status ? h.status : undefined,
    runtime(h.runtimeMin),
    h.genres && list(h.genres.slice(0, 2)),
  ]
    .filter(Boolean)
    .join(" · ");

// One result. The row opens the title page, which owns every way of getting
// the title; the one-click default grab (every aired season of a series), Play
// now and choosing the release by hand are right here, since that is what most
// adds are.
const Hit = ({
  h,
  back,
  streams,
  onKeyDown,
  onAdded,
}: {
  h: SearchHit;
  back: string;
  // Play while downloading is on, so Play now is offered.
  streams: boolean;
  onKeyDown: (e: React.KeyboardEvent) => void;
  onAdded: () => void;
}) => {
  const [, navigate] = useLocation();
  // "grab", "play", "choose", or the release key being started from the picker.
  const [busy, run] = useTasks<string>();
  // The title's seasons and profiles, fetched when the picker opens.
  const [choosing, setChoosing] = useState<ItemDetail>();
  const add = (r: Omit<AddRequest, "imdbId">, key: string) =>
    run(
      key,
      () => downloads.add({ imdbId: h.imdbId, ...r }),
      (added) => {
        reportAdd(added, navigate);
        setChoosing(undefined);
        if (added.downloads.length) onAdded();
      },
    );
  // The title's detail says which episode to open; the player waits for it.
  const startPlayNow = (detail: ItemDetail, pick?: Pick) => {
    const { request, key } = playNow(detail, pick);
    return run(
      pick ? PLAY + pick.release : "play",
      () => downloads.add(request),
      (added) => {
        reportAdd(added, navigate);
        setChoosing(undefined);
        if (playNowStarted(added)) navigate(playPath(h.imdbId, key));
      },
    );
  };
  return (
    <li className="group relative flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-accent/50 has-[a:focus-visible]:ring-1 has-[a:focus-visible]:ring-ring">
      <Link
        href={titlePath(h.imdbId)}
        state={{ ...seedOf(h), back }}
        data-hit
        onKeyDown={onKeyDown}
        className="flex min-w-0 flex-1 items-center gap-3 outline-none after:absolute after:inset-0 after:rounded-lg"
      >
        <div className="w-10 shrink-0">
          <Poster imdbId={h.imdbId} title={h.title} src={h.poster} className="rounded" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium">
            {h.title} {h.year && <span className="font-normal text-muted-foreground">({years(h)})</span>}
          </div>
          <div className="truncate text-xs text-muted-foreground">{meta(h)}</div>
          {h.overview && <div className="mt-0.5 line-clamp-1 text-xs text-muted-foreground/70">{h.overview}</div>}
        </div>
      </Link>
      {h.inLibrary ? (
        <Badge variant="secondary" className="relative shrink-0">
          {msg.in_library()}
        </Badge>
      ) : (
        <>
          <Button
            size="xs"
            variant="secondary"
            className="relative shrink-0"
            disabled={busy !== undefined}
            loading={busy === "grab"}
            icon={<Download />}
            onClick={() => void add({}, "grab")}
          >
            {msg.download()}
          </Button>
          {streams && (
            <Button
              size="xs"
              className="relative shrink-0"
              disabled={busy !== undefined}
              loading={busy === "play"}
              icon={<Play />}
              onClick={() =>
                void run(
                  "play",
                  () => items.get(h.imdbId),
                  (detail) => void startPlayNow(detail),
                )
              }
            >
              <span className="max-sm:sr-only">{msg.play_now()}</span>
            </Button>
          )}
          <ChooseReleaseIcon
            label={msg.choose_release_for({ name: h.year ? `${h.title} (${years(h)})` : h.title })}
            loading={busy === "choose"}
            onClick={() => void run("choose", () => items.get(h.imdbId), setChoosing)}
          />
        </>
      )}
      {choosing && (
        <ReleasePicker
          detail={choosing}
          want={{ imdbId: h.imdbId }}
          busy={busy}
          onPick={(p) =>
            void add(
              {
                release: p.release,
                replace: true,
                quality: p.quality,
                seasons: p.season === undefined ? undefined : [p.season],
                force: p.force,
              },
              p.release,
            )
          }
          onPlay={streams ? (p) => void startPlayNow(choosing, p) : undefined}
          onClose={() => setChoosing(undefined)}
        />
      )}
    </li>
  );
};

// /add?q=&kind=: metadata search. Finding the title is the whole download; the
// title page does the rest and comes back here.
export const AddPage = ({ q, kind, onClose }: Props) => {
  const [, navigate] = useLocation();
  const [draft, setDraft] = useState(q);
  // The latest answer and the search it answers; the previous one stays up while the next runs.
  const [found, setFound] = useState<{ search: string; hits: SearchHit[] }>();
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [playback] = useFetched(() => playbackSetting.get());
  const input = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const needle = draft.trim();
  const here = addPath({ q, kind });
  const searchable = q.length >= 2;
  const hits = searchable ? found?.hits : undefined;
  const busy = searchable && found?.search !== here;

  useEffect(() => input.current?.focus(), []);
  // Back and forward move the URL under the box.
  const [shownQ, setShownQ] = useState(q);
  if (q !== shownQ) {
    setShownQ(q);
    setDraft(q);
  }

  // The URL follows the box after a pause; the search runs off the URL.
  useEffect(() => {
    if (needle === q) return;
    const t = setTimeout(() => navigate(addPath({ q: needle, kind }), { replace: true }), 300);
    return () => clearTimeout(t);
  }, [needle, q, kind, navigate]);

  useEffect(() => {
    if (!searchable) return;
    let stale = false;
    void items.search(q, kind === "all" ? undefined : kind).match(
      (answer) => {
        if (!stale) setFound({ search: here, hits: answer });
      },
      (f) => {
        if (stale) return;
        setFound({ search: here, hits: [] });
        toast.error(f.message);
      },
    );
    return () => {
      stale = true;
    };
  }, [searchable, q, kind, here]);

  const shown = hits?.map((h) => (added.has(h.imdbId) ? { ...h, inLibrary: true } : h));

  // Arrows walk the list; Down from the box enters it, Enter in the box opens the first hit.
  const move = (e: React.KeyboardEvent, from: number) => {
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>("[data-hit]") ?? [])];
    if (e.key === "Enter" && from === -1 && rows[0]) {
      e.preventDefault();
      return rows[0].click();
    }
    const to = e.key === "ArrowDown" ? from + 1 : e.key === "ArrowUp" ? from - 1 : undefined;
    if (to === undefined) return;
    e.preventDefault();
    if (to < 0) input.current?.focus();
    else rows[Math.min(rows.length - 1, to)]?.focus();
  };

  return (
    <Screen back={msg.library()} onClose={onClose} width="2xl" className="pt-6">
      <h1 className="text-2xl leading-tight font-semibold tracking-tight">{msg.add_a_movie_or_series()}</h1>

      <div className="relative mt-4">
        <label htmlFor="add-q" className="sr-only">
          {msg.find_a_movie_or_series()}
        </label>
        <Input
          ref={input}
          id="add-q"
          type="search"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => move(e, -1)}
          placeholder={msg.add_placeholder()}
          autoComplete="off"
          className="h-11 bg-input/20 pl-10 text-base"
        />
        {busy ? (
          <Loader2 aria-hidden className="absolute left-3.5 top-3.5 size-4 animate-spin text-muted-foreground" />
        ) : (
          <SearchIcon
            aria-hidden
            className="pointer-events-none absolute left-3.5 top-3.5 size-4 text-muted-foreground"
          />
        )}
      </div>

      <div role="radiogroup" aria-label={msg.kind()} className="-mx-2.5 mt-3 flex items-center gap-0.5 border-b pb-3">
        {KINDS.map((k) => (
          <button
            key={k.id}
            type="button"
            role="radio"
            aria-checked={kind === k.id}
            onClick={() => navigate(addPath({ q: needle, kind: k.id }), { replace: true })}
            className={cn(
              "relative rounded-md px-2.5 py-1 text-sm text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring",
              kind === k.id && "text-foreground",
            )}
          >
            {k.label()}
            {kind === k.id && (
              <m.span
                aria-hidden
                layoutId="add-kind"
                className="absolute inset-x-2 -bottom-[13px] h-0.5 rounded-full bg-primary"
                transition={{ type: "spring", stiffness: 500, damping: 40 }}
              />
            )}
          </button>
        ))}
      </div>

      <div className="mt-4">
        {shown === undefined ? (
          q.length < 2 && <p className="text-sm text-muted-foreground">{msg.add_intro()}</p>
        ) : shown.length === 0 ? (
          !busy && <p className="text-sm text-muted-foreground">{msg.nothing_found_for({ query: q })}</p>
        ) : (
          <ul ref={listRef} className="-mx-2 space-y-0.5" aria-label={msg.results()}>
            {shown.map((h, i) => (
              <Hit
                key={h.imdbId}
                h={h}
                back={here}
                streams={playback?.streamWhileDownloading === true}
                onKeyDown={(e) => move(e, i)}
                onAdded={() => setAdded((s) => new Set([...s, h.imdbId]))}
              />
            ))}
          </ul>
        )}
      </div>
    </Screen>
  );
};
