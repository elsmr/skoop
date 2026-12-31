import { type RA } from "@skoop/std/result";
import { Check, EyeOff, type LucideIcon, MoreHorizontal, Play, RotateCcw, Trash2, Undo2 } from "lucide-react";
import * as m from "motion/react-m";
import { Fragment, memo, useEffect, useId, useRef, useState } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
  IconButton,
  KbdCombo,
  DUR,
  EASE,
  spring,
  cn,
  ProgressLine,
  Rating,
} from "@skoop/ui";
import { create } from "zustand";
import { Link } from "wouter";
import { navigate } from "wouter/use-browser-location";
import { can } from "@/auth/session";
import { chordOf, hint, SHORTCUTS, type ShortcutId } from "@/keys";
import { isActive, targetKey, type Title } from "@/library/model";
import { RemoveDialog, removeTitle } from "@/title/MoreMenu";
import { useArtColour } from "@/shared/art";
import { Poster, posterId } from "@/shared/Poster";
import { seedOf } from "@/title/seed";
import { clock } from "@/player/labels";
import { nativeMenu } from "@/player/native";
import { artOf, cardView, type Tag as TagView } from "@/library/card";
import { m as msg } from "@/paraglide/messages";
import { useIsStarting } from "@/activity/starting";
import { useMe, usePrefs } from "@/prefs";
import { playPath, titlePath } from "@/routes";
import { refreshWatch, useWatch, markWatch, markUndoable, reportWatch } from "@/api/watch";
import { undoable } from "@/shared/hooks";
import { items } from "@/api/items";

// The one state worth a word, flush to the bottom edge of the art.
const Tag = ({ tone, text }: TagView) => (
  <span
    className={cn(
      "absolute bottom-0 left-1/2 inline-flex h-5 -translate-x-1/2 items-center whitespace-nowrap rounded-t-sm px-2 text-2xs font-semibold leading-none bg-scrim/70 glass-sm",
      tone === "glass" && "text-scrim-foreground",
      tone === "quiet" && "text-scrim-foreground/80",
    )}
  >
    {text}
  </span>
);

// The TV's caption marquee (TitleCard.kt Glide), once per activation: a line too long for its
// slot waits, glides to its end at a steady pace, holds, fades out and comes back at its start.
// Left mid-way, it slides back from wherever it got to; the line is ellipsised again once it is home.
const ACTIVE = ":hover, :has(:focus-visible), [data-held]";
const glide = (card: HTMLElement, active: boolean) => {
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ms = (s: number) => s * 1000;
  const std = `cubic-bezier(${EASE.std.join(",")})`;
  for (const text of card.querySelectorAll<HTMLElement>(".title-card-glide")) {
    const line = text.parentElement;
    if (!line) continue;
    const now = getComputedStyle(text);
    const from = { transform: now.transform, opacity: now.opacity };
    for (const a of text.getAnimations()) a.cancel();
    const over = line.scrollWidth - line.clientWidth;
    if (active && !still && over > 0.5) {
      const pace = ms(over / parseFloat(getComputedStyle(line).getPropertyValue("--speed-glide")));
      const end = `translateX(${-over}px)`;
      const marks = [ms(DUR.glideDelay), pace, ms(DUR.glideHold), ms(DUR.base), ms(DUR.slow)];
      const total = marks.reduce((a, b) => a + b, 0);
      const at = marks.map((_, i) => marks.slice(0, i + 1).reduce((a, b) => a + b, 0) / total);
      line.dataset.glide = "";
      text.animate(
        [
          { ...from, offset: 0, easing: std },
          { transform: "none", opacity: 1, offset: at[0], easing: "linear" },
          { transform: end, opacity: 1, offset: at[1] },
          { transform: end, opacity: 1, offset: at[2], easing: std },
          { transform: end, opacity: 0, offset: at[3] },
          { transform: "none", opacity: 0, offset: at[3], easing: std },
          { transform: "none", opacity: 1, offset: 1 },
        ],
        total,
      );
    } else if (!active && line.dataset.glide !== undefined) {
      text.animate([from, { transform: "none", opacity: 1 }], { duration: ms(DUR.base), easing: std }).onfinish = () =>
        delete line.dataset.glide;
    }
  }
};

// The card a title is opened from carries its art to the title page.
// Motion pairs shared art by id alone and a title can have several cards on a
// page, so only that card holds the id. Picked on press, before the click opens.
// Once the hero has taken the art over the card lets the id go, so the hero
// flies itself back on close (TitlePage), even mid-open, instead of handing
// over to the card's art, which its row clips.
const useOrigin = create<{ card?: string; taken?: boolean }>(() => ({}));
export const taken = () => useOrigin.setState({ taken: true });

// Episode names live only in a title's detail, so whatever names one asks for
// it; undefined until it lands, and for a movie.
export const useEpisodeTitle = (imdbId: string, key: string | undefined) => {
  const [found, setFound] = useState<{ of: string; title?: string }>();
  const of = `${imdbId} ${key}`;
  useEffect(() => {
    if (!key || key === "movie") return;
    let live = true;
    void items
      .get(imdbId)
      .map(
        (d) => live && setFound({ of, title: d.seasons.flatMap((s) => s.episodes).find((e) => e.key === key)?.title }),
      );
    return () => {
      live = false;
    };
  }, [imdbId, key, of]);
  return found?.of === of ? found?.title : undefined;
};

type Action = {
  id: string;
  label: string;
  Icon: LucideIcon;
  keys?: ShortcutId;
  // Where a link would go; `run` does the same where there is none to click.
  href?: string;
  run: () => void;
};

// `t` keeps its identity across snapshots unless something shown here changed
// (model.ts merge).
export const TitleCard = memo(
  ({
    t,
    eager,
    resume = false,
    caption = "always",
  }: {
    t: Title;
    eager?: boolean;
    // In the Continue watching row, which the menu can take the title off.
    resume?: boolean;
    // A wall is scanned by name, so its captions always show; a row shows only the active card's.
    caption?: "always" | "active";
  }) => {
    // The built-in player is preferred, so the card offers Play; otherwise
    // the player choice lives on the title page.
    const direct = usePrefs((p) => (p.player ?? "builtin") === "builtin");
    const watch = useWatch((s) => s.watch);
    const id = useId();
    const origin = useOrigin((s) => s.card === id);
    const shared = useOrigin((s) => s.card === id && !s.taken);
    const pick = () => useOrigin.setState({ card: id, taken: false });
    // Rating sources to show on hover; unset = all.
    const ratings = useMe((s) => s.me?.ratings);
    const starting = useIsStarting(t.imdbId);
    // The key alone is the caption until its name lands.
    const episodeTitle = useEpisodeTitle(t.imdbId, resume ? targetKey(t, watch) : undefined);
    const {
      target,
      key,
      mark,
      progress,
      row,
      series,
      anyWatched,
      seriesDone,
      what,
      incoming,
      watched,
      stalled,
      tag,
      extra,
      imdb,
      meta,
    } = cardView(t, watch, { resume, starting, direct, ratings, episodeTitle });
    const put = (said: string, p: () => RA<unknown>, o?: { hidden?: boolean }) =>
      void undoable(said, () => markUndoable(t.imdbId, p, o), { after: refreshWatch });
    const name = { name: t.title };
    // Warm what the click will need once the pointer settles, not on every pass
    // over the grid. A direct-play card skips the title page, so the player chunk
    // has to be fetched from here.
    const hover = useRef<ReturnType<typeof setTimeout>>(undefined);
    // The glow under an active card is its art's colour, read the first time it is active.
    const [lit, setLit] = useState(false);
    const glow = useArtColour(lit ? artOf(t) : undefined);
    const warm = () => {
      setLit(true);
      clearTimeout(hover.current);
      hover.current = setTimeout(() => {
        items.prefetch(t.imdbId);
        if (key) void import("@/player/PlayerPage");
      }, 150);
    };
    const cool = () => clearTimeout(hover.current);
    // The menu keeps its card looking active while open. The card opens it
    // from the keyboard; ⋯ is for the pointer, so a card is one Tab stop.
    const [held, setHeld] = useState(false);
    const link = useRef<HTMLAnchorElement>(null);
    // Whether the card was active as CSS sees it (ACTIVE), read a frame after the event that may change it.
    const card = useRef<HTMLDivElement>(null);
    const wasActive = useRef(false);
    const sync = () =>
      requestAnimationFrame(() => {
        const el = card.current;
        if (!el || el.matches(ACTIVE) === wasActive.current) return;
        wasActive.current = !wasActive.current;
        glide(el, wasActive.current);
      });
    useEffect(() => {
      sync();
    }, [held]);
    const described = useId();
    // Series in the grid are marked whole; anything else by the episode or film the card stands for.
    const mark1 = (to: boolean) =>
      target === undefined
        ? undefined
        : () =>
            put(to ? msg.a11y14b_marked_watched(name) : msg.a11y14b_marked_unwatched(name), () =>
              series ? markWatch(t.imdbId, { watched: to }) : reportWatch(t.imdbId, target, { watched: to }),
            );
    const seen = series
      ? { watch: seriesDone ? undefined : mark1(true), unwatch: anyWatched ? mark1(false) : undefined }
      : { watch: row?.watched ? undefined : mark1(true), unwatch: row?.watched ? mark1(false) : undefined };
    const removable = can("downloads:write") && (t.onDisk || t.downloads.some(isActive));
    const [confirming, setConfirming] = useState(false);
    const menu = target !== undefined || removable;
    // Under the keys the focused card answers to.
    const shortcuts: Partial<Record<ShortcutId, () => void>> = {
      "card.menu": () => setHeld(true),
      "card.play": key ? () => navigate(playPath(t.imdbId, key), { state: seedOf(t) }) : undefined,
      "card.restart":
        key && mark ? () => navigate(playPath(t.imdbId, key, { at: 0 }), { state: seedOf(t) }) : undefined,
      "card.watched": seen.watch ?? seen.unwatch,
      "card.remove": removable ? () => setConfirming(true) : undefined,
    };
    // What the ⋯ menu offers, and the desktop shell's native menu.
    const actions: Action[] = [
      key && {
        id: "play",
        label: mark ? msg.resume_into({ time: clock(mark.position), what }) : `${msg.play()} ${what}`,
        Icon: Play,
        keys: "card.play" as const,
        href: playPath(t.imdbId, key),
        run: shortcuts["card.play"],
      },
      key &&
        mark && {
          id: "restart",
          label: msg.from_the_beginning(),
          Icon: RotateCcw,
          keys: "card.restart" as const,
          href: playPath(t.imdbId, key, { at: 0 }),
          run: shortcuts["card.restart"],
        },
      { id: "watched", label: msg.mark_watched(), Icon: Check, keys: "card.watched" as const, run: seen.watch },
      {
        id: "unwatched",
        label: msg.mark_unwatched(),
        Icon: Undo2,
        keys: seen.watch ? undefined : ("card.watched" as const),
        run: seen.unwatch,
      },
      !series &&
        target &&
        row &&
        !row.watched && {
          id: "reset",
          label: msg.reset_progress(),
          Icon: Undo2,
          run: () => put(msg.a11y14b_progress_reset(name), () => reportWatch(t.imdbId, target, { watched: false })),
        },
      resume && {
        id: "hide",
        label: msg.hide(),
        Icon: EyeOff,
        run: () => put(msg.a11y14b_hidden(name), () => markWatch(t.imdbId, { hidden: true }), { hidden: true }),
      },
      {
        id: "remove",
        label: msg.remove_from_library_ellipsis(),
        Icon: Trash2,
        keys: "card.remove" as const,
        run: shortcuts["card.remove"],
      },
    ].flatMap((a) => (a && a.run ? [{ ...a, run: a.run }] : []));
    const onCardKey = (e: React.KeyboardEvent) => {
      if (!menu || e.repeat) return;
      const chord = e.key === "ContextMenu" || (e.shiftKey && e.key === "F10") ? "." : chordOf(e);
      const hit = SHORTCUTS.find((s) => s.group === "card" && s.keys.includes(chord));
      const run = hit && shortcuts[hit.id];
      if (!run) return;
      e.preventDefault();
      run();
    };
    return (
      <m.li
        layout
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96, transition: { duration: DUR.fast } }}
        whileTap={{ scale: 0.99 }}
        transition={spring()}
        tabIndex={-1}
        onPointerEnter={warm}
        onPointerLeave={cool}
        onFocus={warm}
        onBlur={cool}
        onContextMenu={nativeMenu(actions)}
      >
        <div
          ref={card}
          className="title-card"
          data-caption={caption}
          data-held={held || undefined}
          style={{ "--art": glow }}
          onPointerEnter={sync}
          onPointerLeave={sync}
          onFocus={sync}
          onBlur={sync}
        >
          <Link
            href={titlePath(t.imdbId)}
            state={seedOf(t)}
            data-card
            data-origin={origin || undefined}
            onPointerDown={pick}
            ref={link}
            onKeyDown={(e) => {
              if (e.key === "Enter") pick();
              onCardKey(e);
            }}
            aria-describedby={menu ? described : undefined}
            aria-keyshortcuts={menu ? "Shift+F10" : undefined}
            className="block w-full rounded-lg text-left outline-none"
          >
            {/* Overlays are placed against the art, not the caption below it. */}
            <div className="title-card-art relative">
              <Poster
                imdbId={t.imdbId}
                title={t.title}
                src={artOf(t)}
                pending={t.pending}
                dim={incoming}
                layoutId={shared ? posterId(t.imdbId) : undefined}
                eager={eager}
                // Picking the origin remounts the art mid-press; a click whose press
                // landed on the old art would never fire.
                className={cn(
                  "title-card-poster pointer-events-none aspect-video rounded-(--card-radius) shadow-raised",
                  stalled && "brightness-60 grayscale",
                )}
              />
              <span
                aria-hidden
                className="title-card-ring pointer-events-none absolute -inset-(--card-ring-offset) rounded-[calc(var(--card-radius)+var(--card-ring-offset))] border-2 border-foreground"
              />
              <div aria-hidden>
                {tag && <Tag {...tag} />}
                {watched && !resume && (
                  <span className="title-card-seen absolute right-2 top-2 grid size-5 place-items-center rounded-full bg-scrim/60 text-scrim-foreground">
                    <Check className="size-3" />
                  </span>
                )}
                {progress !== undefined && (
                  <ProgressLine
                    value={progress}
                    tone={mark?.duration ? "watch" : stalled ? "stalled" : "download"}
                    over="art"
                    className={cn("absolute inset-x-2.5", tag ? "bottom-7" : "bottom-2.5")}
                  />
                )}
              </div>
            </div>
            {/* The caption names the link, so what it shows is what is heard (WCAG 2.5.3). */}
            <div className="title-card-caption mt-(--card-caption-gap) px-0.5">
              <div className="truncate text-body leading-5.5 font-medium">
                <span className="title-card-glide">{t.title}</span>
              </div>
              <div className="mt-px flex truncate text-meta leading-4 text-muted-foreground">
                <span className="title-card-glide flex shrink-0 items-center gap-1">
                  {meta.join(" · ")}
                  {imdb !== undefined && meta.length > 0 && <span aria-hidden>·</span>}
                  {imdb !== undefined && <Rating source="imdb" value={imdb.toFixed(1)} className="font-normal" />}
                </span>
              </div>
            </div>
            {extra && <span className="sr-only">, {extra}</span>}
          </Link>

          {/* A sibling of the card link (anchors do not nest), laid over the art. */}
          {menu && (
            <DropdownMenu open={held} onOpenChange={setHeld}>
              <span id={described} hidden>
                {msg.a11y14b_card_actions()}
              </span>
              <div className="title-card-overlay pointer-events-none absolute inset-x-0 top-0 aspect-video">
                <DropdownMenuTrigger asChild>
                  <IconButton
                    variant="glass"
                    size="xs"
                    tabIndex={-1}
                    label={msg.more_for({ key: t.title })}
                    className="title-card-more pointer-events-auto absolute right-2 top-2 opacity-0 transition-opacity focus-visible:opacity-100"
                  >
                    <MoreHorizontal aria-hidden />
                  </IconButton>
                </DropdownMenuTrigger>
              </div>
              <DropdownMenuContent
                align="end"
                onCloseAutoFocus={(e) => {
                  e.preventDefault();
                  link.current?.focus();
                }}
              >
                {actions.map(({ id: action, label, Icon, href, keys, run }) => {
                  const line = (
                    <>
                      <Icon aria-hidden className="size-4" /> {label}
                      {keys && (
                        <DropdownMenuShortcut>
                          <KbdCombo keys={hint(keys)} />
                        </DropdownMenuShortcut>
                      )}
                    </>
                  );
                  return (
                    <Fragment key={action}>
                      {action === "remove" && target && <DropdownMenuSeparator />}
                      {href ? (
                        <DropdownMenuItem asChild>
                          <Link href={href} state={seedOf(t)}>
                            {line}
                          </Link>
                        </DropdownMenuItem>
                      ) : (
                        <DropdownMenuItem variant={action === "remove" ? "destructive" : undefined} onClick={run}>
                          {line}
                        </DropdownMenuItem>
                      )}
                    </Fragment>
                  );
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          {removable && (
            <RemoveDialog
              open={confirming}
              onOpenChange={setConfirming}
              title={t.title}
              kind={t.kind}
              active={t.downloads.some(isActive)}
              onRemove={() => void removeTitle(t.imdbId, t.title)}
            />
          )}
        </div>
      </m.li>
    );
  },
);
