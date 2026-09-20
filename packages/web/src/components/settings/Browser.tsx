import { ChevronDown, Monitor, Moon, Sun, X } from "lucide-react";
import { Reorder } from "motion/react";
import { type ReactNode, useId, useRef, useState } from "react";
import type { RatingSource, UserPrefs } from "@/api";
import { ImdbSquare, RATING_SOURCES, RtMark, TmdbMark } from "@/components/Marks";
import { Input } from "@/components/ui/input";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { browserLanguages, cap, ISO_639_1, language } from "@/model";
import {
  DEFAULT_SUBTITLES,
  DEFAULT_SUBTITLES_HDR,
  type Prefs,
  presetOf,
  presetStyle,
  SUBTITLE_OPTIONS,
  type SubtitleStyle,
  type Theme,
} from "@/prefs";
import { Switch } from "./Settings";

type Props = {
  prefs: Prefs;
  onChange: (patch: Partial<Prefs>) => void;
  players: string[];
};
type MeProps = { me: UserPrefs | undefined; onMe: (patch: Partial<UserPrefs>) => void; sdhDefault: boolean };

// Each tab says which of its settings stay on this screen and which follow
// the account, so a choice made on the phone is not looked for on the laptop.
const Tier = ({ label, children }: { label: "This screen" | "Your account"; children: ReactNode }) => (
  <section aria-label={label} className="space-y-6">
    <h3 className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{label}</h3>
    {children}
  </section>
);

const RATINGS: Record<RatingSource, { label: string; mark: ReactNode }> = {
  imdb: { label: "IMDb", mark: <ImdbSquare className="h-3.5" /> },
  rottenTomatoes: { label: "Rotten Tomatoes", mark: <RtMark className="h-3.5" /> },
  tmdb: { label: "TMDB", mark: <TmdbMark className="h-3.5" /> },
};

// One bar: the sources that are on, in the order posters and title pages use
// them, then the ones that are off, greyed at the tail. Drag reorders what is
// on; a click flips a source. The order is held here during a drag and saved
// once on drop, since every save is a request.
const RatingsOrder = ({ me, onMe }: Pick<MeProps, "me" | "onMe">) => {
  const on = me?.ratings ?? RATING_SOURCES;
  const settled = [...on, ...RATING_SOURCES.filter((s) => !on.includes(s))];
  const [dragging, setDragging] = useState<RatingSource[]>();
  // The browser fires a click after a drag that ends over the same button.
  const dragged = useRef(false);
  const order = dragging ?? settled;
  const posterSlots = Math.min(2, on.length);
  return (
    <fieldset>
      <legend className="mb-2 text-sm">Ratings</legend>
      <Reorder.Group axis="x" values={order} onReorder={setDragging} className="flex gap-1 rounded-lg bg-muted p-1">
        {order.map((id, i) => {
          const active = on.includes(id);
          return (
            <Reorder.Item
              key={id}
              value={id}
              dragListener={active}
              onDragStart={() => (dragged.current = true)}
              onDragEnd={() => {
                if (dragging) onMe({ ratings: dragging.filter((s) => on.includes(s)) });
                setDragging(undefined);
              }}
              className={cn("flex flex-1", i === posterSlots - 1 && posterSlots < order.length && "mr-2 border-r pr-2")}
            >
              <button
                type="button"
                aria-pressed={active}
                disabled={me === undefined}
                onClick={() => {
                  if (dragged.current) return void (dragged.current = false);
                  onMe({ ratings: active ? on.filter((s) => s !== id) : [...on, id] });
                }}
                className={cn(
                  "flex flex-1 items-center justify-center gap-1.5 rounded-md py-1.5 text-sm text-muted-foreground outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring",
                  active && "cursor-grab bg-background text-foreground shadow-sm active:cursor-grabbing",
                  !active && "[&_svg]:grayscale [&_svg]:opacity-50",
                )}
              >
                {RATINGS[id].mark} {RATINGS[id].label}
              </button>
            </Reorder.Item>
          );
        })}
      </Reorder.Group>
      <p className="mt-1.5 text-xs text-muted-foreground">
        Drag to reorder. Posters show the first two; title pages show all that are on.
      </p>
    </fieldset>
  );
};

const THEMES: { id: Theme; label: string; Icon: typeof Sun }[] = [
  { id: "system", label: "System", Icon: Monitor },
  { id: "light", label: "Light", Icon: Sun },
  { id: "dark", label: "Dark", Icon: Moon },
];

// A segmented control; one row of the subtitle style form. Sized to its
// options and set against the right edge, so a swatch is not a dot in a bar.
const Segmented = <V extends string | number>({
  label,
  value,
  options,
  onChange,
  children,
}: {
  label: string;
  value: V;
  options: { value: V; label: string; swatch?: string }[];
  onChange: (v: V) => void;
  children?: ReactNode;
}) => (
  <div className="flex items-center justify-between gap-3">
    <span className="text-xs text-muted-foreground">{label}</span>
    <div role="radiogroup" aria-label={label} className="grid grid-flow-col auto-cols-fr gap-1 rounded-lg bg-muted p-1">
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          aria-label={o.swatch ? o.label : undefined}
          onClick={() => onChange(o.value)}
          className={cn(
            "flex min-w-9 items-center justify-center rounded-md px-3 py-1 text-xs text-muted-foreground outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring",
            value === o.value && "bg-background text-foreground shadow-sm",
          )}
        >
          {o.swatch ? (
            <span className="size-4 rounded-full border border-black/20" style={{ background: o.swatch }} />
          ) : (
            o.label
          )}
        </button>
      ))}
      {children}
    </div>
  </div>
);

// The last swatch of the colour row: opens the platform picker, and once the
// colour is off the list it wears that colour and reads as the chosen one.
const CustomSwatch = ({ value, on, onChange }: { value: string; on: boolean; onChange: (v: string) => void }) => (
  <label
    aria-label="Custom colour"
    className={cn(
      "flex min-w-9 cursor-pointer items-center justify-center rounded-md px-3 py-1 outline-none transition-colors has-focus-visible:ring-1 has-focus-visible:ring-ring",
      on && "bg-background shadow-sm",
    )}
  >
    <span
      className="size-4 rounded-full border border-black/20"
      style={{ background: on ? value : "conic-gradient(#f87171, #facc15, #4ade80, #60a5fa, #c084fc, #f87171)" }}
    />
    <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="sr-only" />
  </label>
);

// Ordered language tags with a type-to-add list of ISO 639-1 names.
const LanguageTags = ({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string[];
  onChange: (v: string[]) => void;
}) => {
  const id = useId();
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);
  const needle = q.trim().toLowerCase();
  const matches = needle
    ? ISO_639_1.filter(
        (c) => !value.includes(c) && (c.startsWith(needle) || language(c)?.toLowerCase().includes(needle)),
      ).slice(0, 6)
    : [];
  const add = (c: string) => {
    onChange([...value, c]);
    setQ("");
    setCursor(0);
  };
  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const pick = matches[cursor];
    const n = matches.length;
    const handled: Record<string, (() => void) | false> = {
      Enter: pick !== undefined && (() => add(pick)),
      ArrowDown: n > 0 && (() => setCursor((i) => (i + 1) % n)),
      ArrowUp: n > 0 && (() => setCursor((i) => (i - 1 + n) % n)),
      Backspace: q === "" && value.length > 0 && (() => onChange(value.slice(0, -1))),
      Escape: q !== "" && (() => setQ("")),
    };
    const run = handled[e.key];
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    run();
  };
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-sm">
        {label}
      </label>
      <div className="relative">
        <div className="flex min-h-9 flex-wrap items-center gap-1 rounded-md border bg-input/30 px-1.5 py-1 focus-within:ring-2 focus-within:ring-ring">
          {value.map((c) => (
            <span key={c} className="flex h-6 items-center gap-0.5 rounded bg-muted pl-2 pr-0.5 text-xs">
              {language(c) ?? c}
              <button
                type="button"
                aria-label={`Remove ${language(c) ?? c}`}
                onClick={() => onChange(value.filter((x) => x !== c))}
                className="grid size-5 place-items-center rounded text-muted-foreground hover:text-foreground"
              >
                <X aria-hidden className="size-3" />
              </button>
            </span>
          ))}
          <input
            id={id}
            value={q}
            onChange={(e) => (setQ(e.target.value), setCursor(0))}
            onKeyDown={onKey}
            role="combobox"
            aria-expanded={matches.length > 0}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            className="h-6 min-w-20 flex-1 bg-transparent px-1 text-sm outline-none"
          />
        </div>
        {matches.length > 0 && (
          <ul
            id={`${id}-list`}
            role="listbox"
            className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-md border bg-popover/80 p-1 text-sm shadow-md glass"
          >
            {matches.map((c, i) => (
              <li
                key={c}
                role="option"
                aria-selected={i === cursor}
                onMouseDown={(e) => (e.preventDefault(), add(c))}
                onMouseEnter={() => setCursor(i)}
                className={cn("flex cursor-default justify-between rounded px-2 py-1", i === cursor && "bg-accent")}
              >
                {language(c)}
                <span className="text-xs text-muted-foreground">{c}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
};

type Range = "sdr" | "hdr";
// One style for ordinary playback, another for when an HDR picture is on an
// HDR screen; the switch on the preview picks which one is being edited.
const SubtitleStyleForm = ({
  styles,
  onChange,
}: {
  styles: Record<Range, SubtitleStyle>;
  onChange: (range: Range, s: SubtitleStyle) => void;
}) => {
  const [range, setRange] = useState<Range>("sdr");
  const [customise, setCustomise] = useState(false);
  const value = styles[range];
  const preset = presetOf(value, range === "hdr");
  const open = customise || preset === undefined;
  const set = <K extends keyof SubtitleStyle>(k: K, v: SubtitleStyle[K]) => onChange(range, { ...value, [k]: v });
  return (
    <fieldset className="space-y-2">
      <legend className="sr-only">Style</legend>
      {/* The switch sits beside the preview, not inside it: .subtitles sets
          opacity, shadow and stroke that would bleed into the buttons. */}
      <div className="relative">
        <div
          className="subtitles sub-preview flex h-44 items-end justify-center rounded-md pb-5"
          data-hdr={range === "hdr" ? "" : undefined}
        >
          <div aria-hidden className="relative z-10">
            Yippee-ki-yay.
          </div>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <div
              role="radiogroup"
              aria-label="Picture"
              className="absolute right-2 top-2 grid grid-cols-2 gap-0.5 rounded-md bg-black/40 p-0.5 text-white backdrop-blur-sm"
            >
              {(
                [
                  ["sdr", "SDR"],
                  ["hdr", "HDR"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="radio"
                  aria-checked={range === id}
                  onClick={() => setRange(id)}
                  className={cn(
                    "rounded px-2 py-0.5 text-[11px] font-medium text-white/80 outline-none transition-colors hover:text-white focus-visible:ring-1 focus-visible:ring-white",
                    range === id && "bg-white/90 text-black hover:text-black",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </TooltipTrigger>
          <TooltipContent side="left" className="max-w-56">
            HDR applies when an HDR film plays on an HDR screen, where bright white glares.
          </TooltipContent>
        </Tooltip>
      </div>
      <div role="radiogroup" aria-label="Preset" className="grid grid-cols-5 gap-1 rounded-lg bg-muted p-1">
        {SUBTITLE_OPTIONS.preset.map((p) => (
          <button
            key={p.value}
            type="button"
            role="radio"
            aria-checked={preset === p.value}
            onClick={() => onChange(range, presetStyle(p.value, range === "hdr"))}
            className={cn(
              "rounded-md py-1.5 text-xs text-muted-foreground outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring",
              preset === p.value && "bg-background text-foreground shadow-sm",
            )}
          >
            {p.label}
          </button>
        ))}
      </div>
      <button
        type="button"
        aria-expanded={open}
        aria-controls="pref-sub-custom"
        disabled={preset === undefined}
        onClick={() => setCustomise((v) => !v)}
        className="flex items-center gap-1 pt-2 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:hover:text-muted-foreground"
      >
        <ChevronDown aria-hidden className={cn("size-3.5 transition-transform", open && "rotate-180")} />
        {preset === undefined ? "Custom" : "Customise"}
      </button>
      {open && (
        <div id="pref-sub-custom" className="space-y-3 pt-1">
          <Segmented label="Size" value={value.size} options={SUBTITLE_OPTIONS.size} onChange={(v) => set("size", v)} />
          <Segmented
            label="Colour"
            value={value.color}
            options={SUBTITLE_OPTIONS.color.map((o) => ({ ...o, swatch: o.value }))}
            onChange={(v) => set("color", v)}
          >
            <CustomSwatch
              value={value.color}
              on={!SUBTITLE_OPTIONS.color.some((o) => o.value === value.color)}
              onChange={(v) => set("color", v)}
            />
          </Segmented>
          <Segmented label="Edge" value={value.edge} options={SUBTITLE_OPTIONS.edge} onChange={(v) => set("edge", v)} />
          <Segmented
            label="Background"
            value={value.background}
            options={SUBTITLE_OPTIONS.background}
            onChange={(v) => set("background", v)}
          />
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="pref-sub-opacity" className="text-xs text-muted-foreground">
              Brightness
            </label>
            <input
              id="pref-sub-opacity"
              type="range"
              min={50}
              max={100}
              step={5}
              value={Math.round(value.opacity * 100)}
              onChange={(e) => set("opacity", Number(e.target.value) / 100)}
              className="ml-auto w-40 accent-foreground"
            />
            <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">
              {Math.round(value.opacity * 100)}%
            </span>
          </div>
        </div>
      )}
    </fieldset>
  );
};

export const GeneralTab = ({ prefs, onChange, players, me, onMe }: Props & Omit<MeProps, "sdhDefault">) => (
  <div className="space-y-8">
    <Tier label="This screen">
      <fieldset>
        <legend className="mb-2 text-sm">Theme</legend>
        <div role="radiogroup" aria-label="Theme" className="grid grid-cols-3 gap-1 rounded-lg bg-muted p-1">
          {THEMES.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={prefs.theme === id}
              onClick={() => onChange({ theme: id })}
              className={cn(
                "flex items-center justify-center gap-1.5 rounded-md py-1.5 text-sm text-muted-foreground outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring",
                prefs.theme === id && "bg-background text-foreground shadow-sm",
              )}
            >
              <Icon aria-hidden className="size-3.5" /> {label}
            </button>
          ))}
        </div>
      </fieldset>
      <div>
        <label htmlFor="pref-player" className="mb-2 block text-sm">
          Play with
        </label>
        <select
          id="pref-player"
          value={prefs.player ?? "builtin"}
          onChange={(e) => onChange({ player: e.target.value })}
          className="h-9 w-full rounded-md border bg-input/30 px-2 text-sm text-foreground"
        >
          <option value="builtin">Built-in player</option>
          {players.map((p) => (
            <option key={p} value={p}>
              {cap(p)}
            </option>
          ))}
          <option value="custom">Another app…</option>
        </select>
        {prefs.player === "custom" && (
          <div className="mt-2">
            <Input
              aria-label="URL template for the app"
              placeholder="vlc://{url}"
              value={prefs.customPlayer ?? ""}
              onChange={(e) => onChange({ customPlayer: e.target.value })}
            />
            <p className="mt-1 text-xs text-muted-foreground">
              Opened with the file's address in place of <code>{"{url}"}</code>, e.g. <code>vlc://{"{url}"}</code>,{" "}
              <code>iina://weblink?url={"{url}"}</code>, <code>mpv://{"{url}"}</code>.
            </p>
          </div>
        )}
      </div>
    </Tier>
    <Tier label="Your account">
      <LanguageTags
        label="Audio languages"
        value={me?.audio ?? browserLanguages()}
        onChange={(v) => onMe({ audio: v })}
      />
      <RatingsOrder me={me} onMe={onMe} />
    </Tier>
  </div>
);

// Stored on the daemon: it fetches SDH subtitles for anyone who asks, plain
// ones for everyone else, and both when users disagree.
const SdhToggle = ({ me, onMe, sdhDefault }: MeProps) => {
  const sdh = me === undefined ? undefined : (me.sdh ?? sdhDefault);
  return (
    <div className="flex items-center justify-between gap-4">
      <div>
        <div className="text-sm">Hearing-impaired subtitles (SDH)</div>
        <p className="text-xs text-muted-foreground">
          Fetch subtitles with sound cues and speaker names instead of plain ones.
        </p>
      </div>
      <Switch
        label="Hearing-impaired subtitles"
        checked={sdh ?? sdhDefault}
        disabled={sdh === undefined}
        onChange={(v) => onMe({ sdh: v })}
      />
    </div>
  );
};

// Style is a matter of the screen it is read on; languages and SDH are the
// daemon's to act on, so they follow the account.
export const SubtitlesTab = ({ prefs, onChange, me, onMe, sdhDefault }: Omit<Props, "players"> & MeProps) => (
  <div className="space-y-8">
    <Tier label="This screen">
      <SubtitleStyleForm
        styles={{
          sdr: { ...DEFAULT_SUBTITLES, ...prefs.subtitles },
          hdr: { ...DEFAULT_SUBTITLES_HDR, ...prefs.subtitlesHdr },
        }}
        onChange={(range, s) => onChange(range === "hdr" ? { subtitlesHdr: s } : { subtitles: s })}
      />
    </Tier>
    <Tier label="Your account">
      <LanguageTags
        label="Subtitle languages"
        value={me?.languages ?? browserLanguages()}
        onChange={(v) => onMe({ languages: v })}
      />
      <SdhToggle me={me} onMe={onMe} sdhDefault={sdhDefault} />
    </Tier>
  </div>
);
