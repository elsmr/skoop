import type { WatchState } from "@skoop/contract";
import { Library, Play, Plus } from "lucide-react";
import { useMemo } from "react";
import { Link } from "wouter";
import { useWatch } from "@/api/watch";
import { can } from "@/auth/session";
import { artOf, metaOf } from "@/library/card";
import { partwayMark, targetKey, type Title } from "@/library/model";
import { programme, type Section, type Spotlight as Chosen } from "@/library/programme";
import { TitleCard, useEpisodeTitle } from "@/library/TitleCard";
import { rowKeyNav } from "@/keys";
import { m as msg } from "@/paraglide/messages";
import { usePrefs } from "@/prefs";
import { playPath, titlePath } from "@/routes";
import { episodeInWords, left, ownTitle, shortKey } from "@/shared/format";
import { useArtColour } from "@/shared/art";
import { Poster } from "@/shared/Poster";
import { Button, Chip, EmptyState, Heading, ProgressLine, Skeleton, Text } from "@skoop/ui";
import { Row } from "@/shared/row";
import { seedOf } from "@/title/seed";

type Watch = WatchState | undefined;

const REASON: Record<Exclude<Chosen["reason"], "resume">, () => string> = {
  // Of the show; Play opens the one this person is at, which can be an earlier one.
  new: msg.new_episode_this_week,
  fresh: msg.recently_added,
};

// The episode Play opens: its number, then its name once that is known.
const Episode = ({ of, title }: { of: string; title?: string }) => (
  <p className="mt-2 text-body">
    <span className="sr-only">{episodeInWords(of, title)}</span>
    <span aria-hidden className="flex gap-2.5">
      <span className="shrink-0 font-semibold tabular-nums">{shortKey(of)}</span>
      <span className="truncate text-muted-foreground">{ownTitle(title)}</span>
    </span>
  </p>
);

// The one thing best watched next, across the top of the page under the
// header: no carousel, no autoplay. Its art sits to the right and dissolves
// into the page, which its colour washes. Its buttons are a row of their own,
// so the arrow keys reach it from the rows below.
const Spotlight = ({ pick, watch }: { pick: Chosen; watch: Watch }) => {
  const { t } = pick;
  // Offered whatever this browser decodes, as on the title page: the player
  // says why it cannot play a file and what else can.
  const key = targetKey(t, watch);
  const mark = partwayMark(t, watch, key);
  const episodeTitle = useEpisodeTitle(t.imdbId, key);
  const facts = metaOf(t).join(" · ");
  const src = artOf(t, "backdrop");
  const art = useArtColour(src);
  return (
    <section
      aria-labelledby="spotlight"
      style={{ "--art": art }}
      className="spotlight group relative -mx-4 -mt-[calc(var(--header-h-compact)+--spacing(5))] mb-9 overflow-hidden px-4 pt-55 pb-9 sm:-mx-6 sm:-mt-[calc(var(--header-h)+--spacing(5))] sm:px-6 md:flex md:min-h-130 md:flex-col md:justify-end md:pt-40 md:pb-14 lg:-mx-14 lg:px-14"
    >
      <div aria-hidden className="spotlight-spill absolute inset-0" />
      <Link
        href={titlePath(t.imdbId)}
        state={seedOf(t)}
        tabIndex={-1}
        aria-hidden
        className="spotlight-plate grain absolute"
      >
        <Poster
          imdbId={t.imdbId}
          title=""
          src={src}
          eager
          className="aspect-auto size-full rounded-none transition-transform duration-(--duration-page) ease-(--ease-out) motion-safe:group-hover:scale-102"
        />
      </Link>
      <div aria-hidden className="spotlight-scrim pointer-events-none absolute inset-0" />
      <div className="relative md:w-[min(--spacing(130),48%)]">
        <Text variant="eyebrow" className="mb-1.5">
          {pick.reason !== "resume" ? REASON[pick.reason]() : mark ? msg.continue_watching() : msg.home_up_next()}
        </Text>
        <h2 id="spotlight" className="text-display-sm font-semibold md:text-display">
          {t.title}
        </h2>
        {key === undefined || key === "movie" ? (
          facts && <p className="mt-2 text-body text-muted-foreground">{facts}</p>
        ) : (
          <Episode of={key} title={episodeTitle} />
        )}
        {mark?.duration ? (
          <div className="mt-3.5 flex items-center gap-3 text-meta text-muted-foreground">
            <ProgressLine value={mark.position / mark.duration} className="w-42" />
            <span className="tabular-nums">{msg.time_left({ time: left(mark.duration - mark.position) })}</span>
          </div>
        ) : null}
        <div data-row onKeyDown={rowKeyNav} className="mt-6.5 flex gap-2.5">
          {key && (
            <Button asChild size="lg" className="max-md:flex-1">
              <Link href={playPath(t.imdbId, key)} state={seedOf(t)} data-card>
                <Play aria-hidden className="fill-current" />
                {mark ? msg.resume() : msg.play()}
              </Link>
            </Button>
          )}
          <Button asChild size="lg" variant="secondary" className="max-md:flex-1">
            <Link href={titlePath(t.imdbId)} state={seedOf(t)} data-card>
              {msg.details()}
            </Link>
          </Button>
        </div>
      </div>
    </section>
  );
};

// Chips with counts: for a library of a few hundred titles they beat genre tiles.
const Genres = ({ s }: { s: Extract<Section, { kind: "genres" }> }) => (
  <section aria-labelledby="genres" className="title-row-section">
    <div className="title-row-head">
      <Heading id="genres">{msg.home_browse_by_genre()}</Heading>
    </div>
    <ul
      data-row
      onKeyDown={rowKeyNav}
      className="-mx-4 flex gap-2 overflow-x-auto px-4 pt-3.5 pb-8 [scrollbar-width:none] sm:-mx-6 sm:px-6 lg:-mx-14 lg:px-14"
    >
      {s.genres.map((g) => (
        <li key={g.name} className="flex-none">
          <Chip asChild size="md" count={g.count}>
            <Link href={g.href} data-card>
              {g.name}
            </Link>
          </Chip>
        </li>
      ))}
    </ul>
  </section>
);

type Props = { titles: Title[]; loading: boolean; onAdd: () => void };

export const Home = ({ titles, loading, onAdd }: Props) => {
  const watch = useWatch((s) => s.watch);
  const spotlight = usePrefs((p) => p.spotlight);
  const shelves = usePrefs((p) => p.shelves);
  const p = useMemo(() => programme(titles, watch, { spotlight, shelves }), [titles, watch, spotlight, shelves]);
  if (loading) return <Skeleton aria-hidden className="mt-12 aspect-[5/1] w-full" />;
  if (titles.length === 0)
    return can("downloads:write") ? (
      <EmptyState
        icon={<Library />}
        title={msg.nothing_in_library_yet()}
        action={
          <Button icon={<Plus />} onClick={onAdd}>
            {msg.add_a_title()}
          </Button>
        }
      >
        {msg.home_empty()}
      </EmptyState>
    ) : (
      <EmptyState icon={<Library />} title={msg.nothing_in_library_yet()} />
    );
  return (
    <div className="pb-20">
      {p.spotlight && <Spotlight pick={p.spotlight} watch={watch} />}
      <div className="space-y-3.5">
        {p.sections.map((s, i) =>
          s.kind === "genres" ? (
            <Genres key="genres" s={s} />
          ) : (
            <Row key={s.id} title={s.title} more={s.more}>
              {s.items.map((t) => (
                <TitleCard
                  key={t.imdbId}
                  t={t}
                  resume={s.resume}
                  caption={s.resume || s.id === "ready" ? "always" : "active"}
                  eager={i === 0}
                />
              ))}
            </Row>
          ),
        )}
      </div>
    </div>
  );
};
