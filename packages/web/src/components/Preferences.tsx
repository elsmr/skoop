import { ArrowLeft, Monitor, Moon, Sun, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { browserLanguages, ISO_639_1, language } from "@/model";
import {
  DEFAULT_SUBTITLES,
  DEFAULT_SUBTITLES_HDR,
  type Prefs,
  presetOf,
  SUBTITLE_OPTIONS,
  SUBTITLE_PRESETS,
  type SubtitleStyle,
  type Theme,
} from "@/prefs";

type Props = {
  onClose: () => void;
  prefs: Prefs;
  onChange: (patch: Partial<Prefs>) => void;
  players: string[];
};

const THEMES: { id: Theme; label: string; Icon: typeof Sun }[] = [
  { id: "system", label: "System", Icon: Monitor },
  { id: "light", label: "Light", Icon: Sun },
  { id: "dark", label: "Dark", Icon: Moon },
];

export const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// A segmented control; one row of the subtitle style form.
const Segmented = <V extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: V;
  options: { value: V; label: string; swatch?: string }[];
  onChange: (v: V) => void;
}) => (
  <div className="flex items-center gap-3">
    <span className="w-20 shrink-0 text-xs text-muted-foreground">{label}</span>
    <div
      role="radiogroup"
      aria-label={label}
      className="grid flex-1 gap-1 rounded-lg bg-muted p-1"
      style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}
    >
      {options.map((o) => (
        <button
          key={String(o.value)}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          aria-label={o.swatch ? o.label : undefined}
          onClick={() => onChange(o.value)}
          className={cn(
            "flex items-center justify-center rounded-md py-1 text-xs text-muted-foreground outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring",
            value === o.value && "bg-background text-foreground shadow-sm",
          )}
        >
          {o.swatch ? (
            <span className="size-3.5 rounded-full border border-black/20" style={{ background: o.swatch }} />
          ) : (
            o.label
          )}
        </button>
      ))}
    </div>
  </div>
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
            className="absolute inset-x-0 top-full z-10 mt-1 overflow-hidden rounded-md border bg-popover/95 p-1 text-sm shadow-md glass"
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
// HDR screen; the switch picks which one the controls below edit.
const SubtitleStyleForm = ({
  styles,
  onChange,
}: {
  styles: Record<Range, SubtitleStyle>;
  onChange: (range: Range, s: SubtitleStyle) => void;
}) => {
  const [range, setRange] = useState<Range>("sdr");
  const value = styles[range];
  const preset = presetOf(value);
  const set = <K extends keyof SubtitleStyle>(k: K, v: SubtitleStyle[K]) => onChange(range, { ...value, [k]: v });
  return (
    <fieldset className="space-y-2">
      <div className="mb-2 flex items-center justify-between">
        <legend className="text-sm">Subtitles</legend>
        <div role="radiogroup" aria-label="Picture" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-0.5">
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
                "rounded-md px-2.5 py-0.5 text-xs text-muted-foreground outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring",
                range === id && "bg-background text-foreground shadow-sm",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <div role="radiogroup" aria-label="Preset" className="grid grid-cols-5 gap-1 rounded-lg bg-muted p-1">
        {SUBTITLE_OPTIONS.preset.map((p) => (
          <button
            key={p.value}
            type="button"
            role="radio"
            aria-checked={preset === p.value}
            onClick={() => onChange(range, SUBTITLE_PRESETS[p.value] ?? DEFAULT_SUBTITLES)}
            className={cn(
              "rounded-md py-1.5 text-xs text-muted-foreground outline-none transition-colors focus-visible:ring-1 focus-visible:ring-ring",
              preset === p.value && "bg-background text-foreground shadow-sm",
            )}
          >
            {p.label}
          </button>
        ))}
      </div>
      <div
        className="subtitles flex h-24 items-end justify-center rounded-md bg-[radial-gradient(ellipse_at_top,#4a5a7a,#0b0f1a_70%)] pb-3"
        data-hdr={range === "hdr" ? "" : undefined}
        aria-hidden
      >
        <div>Yippee-ki-yay.</div>
      </div>
      <Segmented label="Size" value={value.size} options={SUBTITLE_OPTIONS.size} onChange={(v) => set("size", v)} />
      <Segmented
        label="Colour"
        value={value.color}
        options={SUBTITLE_OPTIONS.color.map((o) => ({ ...o, swatch: o.value }))}
        onChange={(v) => set("color", v)}
      />
      <Segmented label="Edge" value={value.edge} options={SUBTITLE_OPTIONS.edge} onChange={(v) => set("edge", v)} />
      <Segmented
        label="Background"
        value={value.background}
        options={SUBTITLE_OPTIONS.background}
        onChange={(v) => set("background", v)}
      />
      <div className="flex items-center gap-3">
        <label htmlFor="pref-sub-opacity" className="w-20 shrink-0 text-xs text-muted-foreground">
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
          className="flex-1 accent-foreground"
        />
        <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">
          {Math.round(value.opacity * 100)}%
        </span>
      </div>
      <p className="text-xs text-muted-foreground">
        HDR applies when an HDR film plays on an HDR screen, where bright white glares.
      </p>
    </fieldset>
  );
};

export const Preferences = ({ onClose, prefs, onChange, players }: Props) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <>
      <div className="sticky top-0 z-30 border-b bg-background/95 glass">
        <div className="mx-auto flex h-12 max-w-5xl items-center px-4 sm:px-6">
          <Button size="sm" variant="ghost" className="-ml-2 gap-1.5 text-muted-foreground" onClick={onClose}>
            <ArrowLeft aria-hidden className="size-4" /> Library
          </Button>
        </div>
      </div>
      <main id="main" className="mx-auto max-w-md px-4 pb-16 pt-8 sm:px-6" tabIndex={-1}>
        <h1 className="text-2xl font-semibold tracking-tight">Preferences</h1>
        <p className="mt-1 text-sm text-muted-foreground">For this browser. What Skoop does is in config.toml.</p>
        <div className="mt-8 space-y-6">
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
          <SubtitleStyleForm
            styles={{
              sdr: { ...DEFAULT_SUBTITLES, ...prefs.subtitles },
              hdr: { ...DEFAULT_SUBTITLES_HDR, ...prefs.subtitlesHdr },
            }}
            onChange={(range, s) => onChange(range === "hdr" ? { subtitlesHdr: s } : { subtitles: s })}
          />
          <LanguageTags
            label="Audio languages"
            value={prefs.audioLanguages ?? browserLanguages()}
            onChange={(v) => onChange({ audioLanguages: v })}
          />
          <LanguageTags
            label="Subtitle languages"
            value={prefs.languages ?? browserLanguages()}
            onChange={(v) => onChange({ languages: v })}
          />
        </div>
      </main>
    </>
  );
};
