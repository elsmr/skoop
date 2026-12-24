import { ArrowUpDown, Library, Pin, Plus, SlidersHorizontal } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { toast, Button, EmptyState, Skeleton, DUR, EASE, spring, cn, PHONE, useMedia } from "@skoop/ui";
import { type Choice, Facet, FilterPanel, type Option, WORD } from "@/library/FiltersMenu";
import { TitleCard } from "@/library/TitleCard";
import { gridKeyNav, roving } from "@/keys";
import {
  cycleGenre,
  facets,
  type Filters,
  matching,
  NO_FILTERS,
  SORTS,
  type Tab,
  view,
  WATCHES,
} from "@/library/filters";
import type { Title } from "@/library/model";
import { chips, heading, headingText, noun, type Part, shelfName, shelfTitle, WATCH_WORD } from "@/library/sentence";
import { m as msg } from "@/paraglide/messages";
import { setPrefs, usePrefs } from "@/prefs";
import { type LibraryState, libraryPath } from "@/routes";
import { useWatch } from "@/api/watch";

// One desktop row of the widest grid; the rest lazy-load on scroll.
const EAGER_POSTERS = 8;
const GRID =
  "grid grid-cols-2 gap-x-3 gap-y-5 sm:grid-cols-[repeat(auto-fill,minmax(--spacing(50),1fr))] sm:gap-x-5 sm:gap-y-8 lg:grid-cols-[repeat(auto-fill,minmax(--spacing(57.5),1fr))]";
const TABS: Tab[] = ["movie", "series", "all"];

const WallSkeleton = () => (
  <div aria-hidden className={GRID}>
    {Array.from({ length: 12 }, (_, i) => (
      <div key={i}>
        <Skeleton className="aspect-video" />
        <Skeleton className="mt-2.5 h-4.5 w-3/4 rounded-sm" />
        <Skeleton className="mt-1 h-3 w-1/3 rounded-sm" />
      </div>
    ))}
  </div>
);

// ⌘F opens the Filter panel, from anywhere: the state outlives the shelf, so
// it opens once the shelf it navigated to has mounted.
export const useFilterPanel = () => {
  const [open, setOpen] = useState(false);
  return { open, setOpen, reveal: () => setOpen(true) };
};

// The shelf's tools are tonal pills; Clear is quieter, a word until hovered.
const TOOL =
  "inline-flex h-9 items-center gap-1.5 rounded-full bg-muted px-3.5 text-body font-medium text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-accent disabled:pointer-events-none disabled:opacity-60";
const LINK =
  "inline-flex h-9 items-center rounded-full px-3 text-body text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring";

// The count in the sentence ticks when it changes.
const Count = ({ children }: { children: string | number }) => (
  <AnimatePresence initial={false} mode="popLayout">
    <m.span
      key={children}
      initial={{ y: -6, opacity: 0.3 }}
      animate={{ y: 0, opacity: 1 }}
      transition={spring()}
      className="inline-block min-w-[1ch] font-semibold text-foreground tabular-nums"
    >
      {children}
    </m.span>
  </AnimatePresence>
);

// /movies, /series and /library: a heading that is the shelf's name, or the
// sentence its filters make, with the Filter panel and the sort beside it; then the wall.
export const Shelf = ({
  lib,
  setLib,
  titles,
  loading,
  filter: panel,
  onAdd,
}: {
  lib: LibraryState;
  setLib: (patch: Partial<LibraryState>) => void;
  titles: Title[];
  loading: boolean;
  filter: ReturnType<typeof useFilterPanel>;
  onAdd: () => void;
}) => {
  const { tab, f, sort, q } = lib;
  const watch = useWatch((s) => s.watch);
  const saved = usePrefs((p) => p.shelves);
  const narrow = useMedia(PHONE);
  const setF = (next: Filters) => setLib({ f: next });
  const mine = useMemo(() => (tab === "all" ? titles : titles.filter((t) => t.kind === tab)), [titles, tab]);
  const facet = useMemo(() => facets(mine), [mine]);
  const shown = useMemo(() => view(mine, tab, f, sort, q, watch), [mine, tab, f, sort, q, watch]);
  const count = (next: Filters, kind = tab) => matching(titles, kind, next, q, watch).length;
  const n = shown.length;
  const applied = chips(f, q);
  const parts = heading(tab, f, q);
  const title = parts.length ? headingText(parts) : shelfTitle(tab);
  const path = libraryPath(lib);
  const pinned = saved.some((s) => s.path === path);
  const save = () => {
    const name = shelfName(
      tab,
      applied,
      saved.map((s) => s.name),
    );
    setPrefs({ shelves: [...saved, { name, path }] });
    toast.success(msg.shelf_saved({ name }));
  };
  // Removing a filter can take the focused word or button with it; the heading catches focus.
  const h1 = useRef<HTMLHeadingElement>(null);
  const was = useRef(path);
  useEffect(() => {
    if (was.current === path) return;
    was.current = path;
    if (document.activeElement === document.body) h1.current?.focus();
  }, [path]);

  const watchOptions: Option[] = [undefined, ...WATCHES].flatMap((w) => {
    const c = count({ ...f, watch: w });
    return c || f.watch === w
      ? [
          {
            key: w ?? "any",
            label: w ? WATCH_WORD[w]() : msg.shelf_watch_any(),
            count: c,
            on: f.watch === w,
            pick: () => setF({ ...f, watch: w }),
          },
        ]
      : [];
  });
  const genreOptions: Option[] = facet.genres.flatMap((g) => {
    const inc = f.genres.includes(g);
    const exc = f.noGenres.includes(g);
    const c = count({
      ...f,
      genres: [...f.genres.filter((x) => x !== g), g],
      noGenres: f.noGenres.filter((x) => x !== g),
    });
    return c || inc || exc
      ? [
          {
            key: g,
            label: exc ? msg.shelf_not({ genre: g }) : g,
            count: exc ? undefined : c,
            on: exc ? "neg" : inc,
            pick: () => setF(cycleGenre(f, g)),
          },
        ]
      : [];
  });
  const decadeOptions: Option[] = facet.decades.map((d) => ({
    key: d,
    label: d,
    count: count({ ...f, decades: [d] }),
    on: f.decades.includes(d),
    pick: () => setF({ ...f, decades: f.decades.includes(d) ? f.decades.filter((x) => x !== d) : [...f.decades, d] }),
  }));
  const states = [
    { key: "any", label: msg.shelf_anywhere(), patch: { active: false, following: false } },
    { key: "active", label: msg.shelf_state_downloading(), patch: { active: true, following: false } },
    { key: "following", label: msg.shelf_state_following(), patch: { active: false, following: true } },
  ];
  const stateOptions: Option[] = states.flatMap(({ key, label, patch }) => {
    const c = count({ ...f, ...patch });
    const on = f.active === patch.active && f.following === patch.following;
    return c || on ? [{ key, label, count: c, on, pick: () => setF({ ...f, ...patch }) }] : [];
  });
  const kindOptions: Option[] = TABS.map((k) => ({
    key: k,
    label: noun(k, 2),
    count: count(f, k),
    on: k === tab,
    pick: () => setLib({ tab: k }),
  }));
  const sortOptions: Option[] = SORTS.map((s) => ({
    key: s.id,
    label: s.label(),
    on: s.id === sort,
    pick: () => setLib({ sort: s.id }),
  }));
  const fixes = applied
    .map((c) => ({ c, n: matching(titles, tab, c.without.f, c.without.q, watch).length }))
    .filter((x) => x.n > 0)
    .toSorted((a, b) => b.n - a.n)
    .slice(0, 3);
  const watchMenu = { title: msg.shelf_facet_watch(), options: watchOptions };
  const genreMenu = { title: msg.shelf_genres(), options: genreOptions, multi: true, hint: msg.shelf_genre_hint() };
  const decadeMenu = { title: msg.year(), options: decadeOptions, multi: true, hint: msg.shelf_decade_hint() };
  const stateMenu = { title: msg.downloads(), options: stateOptions };
  const sortMenu = { title: msg.sort_by(), options: sortOptions };
  const sortName = sortOptions.find((o) => o.on)?.label;
  const choices: Choice[] = [...(narrow ? [sortMenu] : []), watchMenu, genreMenu, decadeMenu, stateMenu];
  // The heading's words that open a menu of their own; the rest open the panel.
  const menus: Partial<Record<Part["facet"], Choice & { multi?: boolean }>> = {
    watch: watchMenu,
    genre: genreMenu,
    kind: { title: msg.shelf_facet_kind(), options: kindOptions },
    time: decadeMenu,
    state: stateMenu,
  };

  return (
    <section aria-labelledby="shelf-title" className="pb-16">
      <title>{msg.a11y_page_title({ page: title })}</title>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 pb-6 sm:flex-nowrap">
        {/* Filtered, the count runs on after the sentence's last line, or wraps under it. */}
        <div
          className={
            parts.length
              ? "min-w-0 max-w-224 text-balance max-sm:contents"
              : "flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-1 max-sm:contents"
          }
        >
          <h1
            ref={h1}
            id="shelf-title"
            tabIndex={-1}
            className={
              parts.length
                ? "text-title leading-snug font-semibold outline-none sm:inline sm:text-display-sm sm:leading-snug"
                : "text-display-sm font-semibold outline-none sm:text-display"
            }
          >
            {parts.length
              ? parts.map((p, i) => {
                  const menu = menus[p.facet];
                  return (
                    <Fragment key={i}>
                      {p.sep}
                      {menu ? (
                        <Facet word={p.text} {...menu} />
                      ) : (
                        <button
                          type="button"
                          className={WORD}
                          aria-label={p.facet === "q" ? msg.shelf_remove({ label: p.text }) : undefined}
                          onClick={() => (p.facet === "q" ? setLib({ q: "" }) : panel.setOpen(true))}
                        >
                          {p.text}
                        </button>
                      )}
                    </Fragment>
                  );
                })
              : title}
          </h1>
          {!loading && (
            <p className={cn("text-meta text-muted-foreground", parts.length > 0 && "sm:ml-3 sm:inline-block")}>
              {parts.length ? (
                <>
                  <Count>{n}</Count> {noun(tab, n)}
                </>
              ) : (
                <span className="tabular-nums">{n}</span>
              )}
            </p>
          )}
        </div>
        {!loading && mine.length > 0 && (
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {applied.length > 0 && (
              <button type="button" className={LINK} onClick={() => setLib({ f: NO_FILTERS, q: "" })}>
                {msg.shelf_clear()}
              </button>
            )}
            <FilterPanel
              open={panel.open}
              onOpenChange={panel.setOpen}
              trigger={
                <button type="button" className={TOOL}>
                  <SlidersHorizontal aria-hidden className="size-3.5" />
                  <span className="max-sm:sr-only">{msg.shelf_filter()}</span>
                  {applied.length > 0 && <span className="text-muted-foreground tabular-nums">{applied.length}</span>}
                </button>
              }
              choices={choices}
              save={
                applied.length > 0 && (
                  <Button variant="ghost" size="sm" onClick={save} disabled={pinned}>
                    <Pin aria-hidden className="size-3.5" />
                    {pinned ? msg.shelf_pinned() : msg.shelf_save()}
                  </Button>
                )
              }
              tab={tab}
              f={f}
              setF={setF}
              facet={facet}
              count={count}
              shown={n}
            />
            <Facet
              word={
                <span className="inline-flex items-center gap-1.5">
                  <ArrowUpDown aria-hidden className="size-3.5" />
                  {sortName}
                </span>
              }
              label={`${msg.sort_by()}: ${sortName}`}
              {...sortMenu}
              className={`${TOOL} no-underline max-sm:hidden`}
            />
          </div>
        )}
      </div>

      {loading ? (
        <div className="mt-8">
          <WallSkeleton />
        </div>
      ) : mine.length === 0 ? (
        <EmptyState
          icon={<Library />}
          title={msg.nothing_in_library_yet()}
          action={
            <Button size="sm" icon={<Plus />} onClick={onAdd}>
              {msg.add_a_title()}
            </Button>
          }
        />
      ) : (
        <>
          <p role="status" className="sr-only">
            {msg.shelf_stat_count({ count: n, noun: noun(tab, n) })}
          </p>

          {n > 0 ? (
            <m.ul
              key={path}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: DUR.base, ease: EASE.std }}
              className={GRID}
              ref={roving}
              onKeyDown={gridKeyNav}
            >
              {shown.map((t, i) => (
                <TitleCard key={t.imdbId} t={t} eager={i < EAGER_POSTERS} />
              ))}
            </m.ul>
          ) : (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <h2 className="text-title font-medium">{msg.shelf_nothing()}</h2>
              <div className="flex flex-wrap justify-center gap-2">
                {fixes.length > 0 ? (
                  fixes.map(({ c, n: left }) => (
                    <Button key={c.key} variant="secondary" size="sm" onClick={() => setLib(c.without)}>
                      {msg.shelf_remove_count({ label: c.label, count: left })}
                    </Button>
                  ))
                ) : (
                  <Button variant="secondary" size="sm" onClick={() => setLib({ f: NO_FILTERS, q: "" })}>
                    {msg.shelf_clear_all()}
                  </Button>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
};
