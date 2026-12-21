import { Ban, Check, Circle } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  Button,
  Chip,
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Heading,
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  cn,
  PHONE,
  useMedia,
} from "@skoop/ui";
import { m as msg } from "@/paraglide/messages";
import {
  type facets,
  type Filters as F,
  IMDB_MIN,
  NO_FILTERS,
  RESOLUTIONS,
  RT_MIN,
  RUNTIMES,
  SIZES,
  type Tab,
} from "@/library/filters";
import { noun } from "@/library/sentence";
import { cap } from "@/shared/format";
import { language } from "@/shared/languages";

// One choice in a facet: `on` "neg" is an excluded genre.
export type Option = { key: string; label: string; count?: number; on: boolean | "neg"; pick: () => void };

const Glyph = ({ on, multi }: { on: Option["on"]; multi: boolean }) => (
  <span aria-hidden className="grid w-4 place-items-center">
    {on === "neg" ? (
      <Ban className="size-3.5 text-primary" />
    ) : on && multi ? (
      <Check className="size-4 text-foreground" />
    ) : on ? (
      <Circle className="size-2 fill-primary text-primary" />
    ) : null}
  </span>
);

const Label = ({ o }: { o: Option }) => (
  <>
    <span className={cn("flex-1", o.on === "neg" && "text-muted-foreground line-through")}>{o.label}</span>
    {o.count !== undefined && <span className="text-2xs tabular-nums text-muted-foreground">{o.count}</span>}
  </>
);

// A word of the heading sentence: dotted and faint until pointed at, focused or open.
export const WORD =
  "rounded-md px-0.5 underline decoration-foreground/30 decoration-2 underline-offset-[0.16em] outline-none transition-colors hover:decoration-ring focus-visible:decoration-ring focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:bg-muted data-[state=open]:decoration-ring";

// A word that opens the menu of its values, with live counts.
export const Facet = ({
  word,
  label,
  title,
  options,
  multi = false,
  hint,
  className,
}: {
  word: ReactNode;
  // When the word alone does not say what it sets; the menu then names it too.
  label?: string;
  title: string;
  options: Option[];
  // Several can be on, and picking one keeps the menu open.
  multi?: boolean;
  hint?: string;
  className?: string;
}) => {
  const narrow = useMedia(PHONE);
  const [open, setOpen] = useState(false);
  const trigger = (
    <button type="button" aria-label={label} className={cn(WORD, className)}>
      {word}
    </button>
  );
  if (narrow)
    return (
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger asChild>{trigger}</SheetTrigger>
        <SheetContent closeLabel={msg.close()} className="gap-0 pb-5">
          <SheetHeader>
            <SheetTitle>{title}</SheetTitle>
          </SheetHeader>
          <div className="overflow-y-auto px-2">
            {options.map((o) => (
              <button
                key={o.key}
                type="button"
                aria-pressed={o.on !== false}
                onClick={() => {
                  o.pick();
                  if (!multi) setOpen(false);
                }}
                className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-body outline-none hover:bg-accent focus-visible:bg-accent"
              >
                <Glyph on={o.on} multi={multi} />
                <Label o={o} />
              </button>
            ))}
            {hint && <p className="px-3 pt-2 text-2xs text-muted-foreground">{hint}</p>}
          </div>
        </SheetContent>
      </Sheet>
    );
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" aria-label={title} className="max-h-80 min-w-56 p-1.5">
        {label && <DropdownMenuLabel className="text-meta text-muted-foreground">{title}</DropdownMenuLabel>}
        {multi ? (
          options.map((o) => (
            // An excluded value is the third state, read out as mixed.
            <DropdownMenuCheckboxItem
              key={o.key}
              checked={o.on === "neg" ? "indeterminate" : o.on}
              onSelect={(e) => {
                e.preventDefault();
                o.pick();
              }}
            >
              <Label o={o} />
            </DropdownMenuCheckboxItem>
          ))
        ) : (
          <DropdownMenuRadioGroup value={options.find((o) => o.on === true)?.key ?? ""}>
            {options.map((o) => (
              <DropdownMenuRadioItem key={o.key} value={o.key} onSelect={o.pick}>
                <Label o={o} />
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        )}
        {hint && <p className="px-2 pb-1 pt-2 text-2xs text-muted-foreground">{hint}</p>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

// A value in the Filter panel: lit while on, faded when it would leave nothing.
const Toggle = ({
  label,
  on,
  count,
  onClick,
}: {
  label: string;
  on: Option["on"];
  count?: number;
  onClick: () => void;
}) => (
  <Chip pressed={on === "neg" ? "exclude" : on} count={count} disabled={on === false && count === 0} onClick={onClick}>
    {label}
  </Chip>
);

const Group = ({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) => (
  <section className="space-y-2.5">
    <Heading as="h3" variant="eyebrow">
      {title}
    </Heading>
    <div className="flex flex-wrap gap-2">{children}</div>
    {hint && <p className="text-2xs text-muted-foreground">{hint}</p>}
  </section>
);

// A facet of the sentence, laid out in the panel.
export type Choice = { title: string; options: Option[]; hint?: string };

const toggled = <T,>(xs: T[], v: T) => (xs.includes(v) ? xs.filter((x) => x !== v) : [...xs, v]);
type Flag = { [K in keyof F]-?: F[K] extends boolean ? K : never }[keyof F];

// Every filter, grouped, with live counts; it applies as you tap. A popover
// under its button, a bottom sheet on a phone.
export const FilterPanel = ({
  open,
  onOpenChange,
  trigger,
  choices,
  save,
  tab,
  f,
  setF,
  facet,
  count,
  shown,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: ReactNode;
  choices: Choice[];
  save?: ReactNode;
  tab: Tab;
  f: F;
  setF: (f: F) => void;
  facet: ReturnType<typeof facets>;
  // How many titles a filter would show.
  count: (f: F) => number;
  shown: number;
}) => {
  const flag = (k: Flag, label: string) => (
    <Toggle
      key={k}
      label={label}
      on={f[k]}
      count={count({ ...f, [k]: true })}
      onClick={() => setF({ ...f, [k]: !f[k] })}
    />
  );
  const one = <K extends keyof F>(k: K, v: F[K], label: string) => (
    <Toggle
      key={label}
      label={label}
      on={f[k] === v}
      count={count({ ...f, [k]: v })}
      onClick={() => setF({ ...f, [k]: f[k] === v ? NO_FILTERS[k] : v })}
    />
  );
  const people = (k: "cast" | "director", names: string[]) => names.slice(0, 12).map((p) => one(k, p, p));
  const body = (
    <>
      <div className="flex-1 space-y-6 overflow-y-auto px-5 pb-6">
        {choices.map((c) => (
          <Group key={c.title} title={c.title} hint={c.hint}>
            {c.options.map((o) => (
              // The sentence's words double as labels here, where they stand alone.
              <Toggle key={o.key} label={cap(o.label)} on={o.on} count={o.count} onClick={o.pick} />
            ))}
          </Group>
        ))}
        <Group title={msg.shelf_rating()}>
          {IMDB_MIN.map((min) => one("imdb", min, msg.imdb_min({ min })))}
          {RT_MIN.map((min) => one("rt", min, msg.rt_min({ min })))}
        </Group>
        {facet.languages.length > 1 && (
          <Group title={msg.language()}>{facet.languages.map((l) => one("language", l, language(l) ?? l))}</Group>
        )}
        <Group title={msg.shelf_quality()}>
          {RESOLUTIONS.map((r) => (
            <Toggle
              key={r.id}
              label={r.label}
              on={f.resolution.includes(r.id)}
              count={count({ ...f, resolution: [r.id] })}
              onClick={() => setF({ ...f, resolution: toggled(f.resolution, r.id) })}
            />
          ))}
          {flag("hdr", "HDR")}
          {flag("dolby", msg.dolby_dts_audio())}
          {flag("playable", msg.plays_in_this_browser())}
        </Group>
        <Group title={msg.shelf_length()}>
          {RUNTIMES.map((r) => (
            <Toggle
              key={r.id}
              label={r.label()}
              on={f.runtime.includes(r.id)}
              count={count({ ...f, runtime: [r.id] })}
              onClick={() => setF({ ...f, runtime: toggled(f.runtime, r.id) })}
            />
          ))}
        </Group>
        <Group title={msg.shelf_subtitles()}>
          {flag("noSubs", msg.missing_subtitles())}
          {flag("embeddedSubs", msg.subtitles_only_inside_file())}
        </Group>
        {facet.cast.length > 0 && <Group title={msg.shelf_people()}>{people("cast", facet.cast)}</Group>}
        {facet.directors.length > 0 && (
          <Group title={msg.shelf_directors()}>{people("director", facet.directors)}</Group>
        )}
        {tab !== "movie" && (
          <Group title={msg.series()}>
            {flag("missing", msg.missing_episodes())}
            {flag("complete", msg.complete())}
            {flag("fresh", msg.new_episode_this_week())}
            {(["continuing", "ended"] as const).map((s) => (
              <Toggle
                key={s}
                label={s === "continuing" ? msg.still_running() : msg.ended()}
                on={f.status.includes(s)}
                count={count({ ...f, status: [s] })}
                onClick={() => setF({ ...f, status: toggled(f.status, s) })}
              />
            ))}
          </Group>
        )}
        {tab !== "series" && (
          <Group title={msg.movies()}>
            {flag("unreleased", msg.not_out_yet_short())}
            {flag("unrated", msg.unrated())}
            {flag("extras", msg.has_extras())}
          </Group>
        )}
        <Group title={msg.shelf_size()}>{SIZES.map((s) => one("size", s.id, s.label()))}</Group>
      </div>
      <div className="flex items-center gap-2 border-t p-4">
        {save}
        <Button size="sm" className="ml-auto" onClick={() => onOpenChange(false)}>
          {msg.shelf_show_n({ count: shown, noun: noun(tab, shown) })}
        </Button>
      </div>
    </>
  );
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetTrigger asChild>{trigger}</SheetTrigger>
      <SheetContent closeLabel={msg.close()} anchored className="gap-0 sm:w-112 sm:pt-5">
        <SheetHeader className="p-5 pb-3 sm:sr-only">
          <SheetTitle className="text-title">{msg.shelf_filter()}</SheetTitle>
        </SheetHeader>
        {body}
      </SheetContent>
    </Sheet>
  );
};
