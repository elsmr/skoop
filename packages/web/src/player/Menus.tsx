import {
  Airplay,
  AudioLines,
  Captions,
  Cast as CastIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Minus,
  Monitor,
  Plus,
  TvMinimal,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { CastDevice, CastSubtitles, MediaFile } from "@/api";
import { Tip } from "@/components/Shortcuts";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { audioLabel, type Label } from "@/player/labels";
import { trackLabel } from "@/player/subtitles";
import type { Cast } from "@/player/useCast";
import type { Remote } from "@/player/useRemote";
import type { useSubtitles } from "@/player/useSubtitles";
import {
  DEFAULT_SUBTITLES,
  DEFAULT_SUBTITLES_HDR,
  type Option,
  type Prefs,
  presetOf,
  presetStyle,
  SUBTITLE_OPTIONS,
  type SubtitleStyle,
  subtitleStyle,
} from "@/prefs";

// A menu row with a check on the chosen one. `stay` keeps the menu open, for
// rows whose effect is visible behind it.
const Choice = ({
  label,
  on,
  stay,
  swatch,
  icon,
  onSelect,
}: {
  label: Label;
  on: boolean;
  stay?: boolean;
  swatch?: string;
  icon?: React.ReactNode;
  onSelect: () => void;
}) => (
  <DropdownMenuItem
    onSelect={(e) => {
      if (stay) e.preventDefault();
      onSelect();
    }}
    aria-checked={on}
    role="menuitemradio"
    className="pr-3 pl-8"
  >
    {on && <Check className="absolute left-2 size-4" />}
    {swatch && <Swatch color={swatch} />}
    {icon}
    <span className="truncate">{label.name}</span>
    {label.detail && <span className="ml-auto pl-4 text-xs text-muted-foreground">{label.detail}</span>}
  </DropdownMenuItem>
);

const Swatch = ({ color }: { color: string }) => (
  <span aria-hidden className="size-3 shrink-0 rounded-full border border-black/20" style={{ background: color }} />
);

// A row that drills into a page, showing the current value on the right.
const Row = ({
  label,
  value,
  swatch,
  onSelect,
}: {
  label: string;
  value: string;
  swatch?: string;
  onSelect: () => void;
}) => (
  <DropdownMenuItem onSelect={(e) => (e.preventDefault(), onSelect())} aria-haspopup="menu">
    <span>{label}</span>
    <span className="ml-auto flex items-center gap-1.5 pl-4 text-xs text-muted-foreground">
      {swatch && <Swatch color={swatch} />}
      {value}
      <ChevronRight />
    </span>
  </DropdownMenuItem>
);

const Back = ({ label, onSelect }: { label: string; onSelect: () => void }) => (
  <DropdownMenuItem
    onSelect={(e) => (e.preventDefault(), onSelect())}
    className="-mx-1 -mt-1 mb-1 rounded-none border-b px-2 py-2 font-medium"
  >
    <ChevronLeft />
    {label}
  </DropdownMenuItem>
);

export const AudioMenu = ({
  file,
  audioIdx,
  onPick,
  className,
}: {
  file: MediaFile;
  audioIdx: number;
  onPick: (i: number) => void;
  className?: string;
}) => (
  <DropdownMenu>
    <Tip label="Audio track">
      <DropdownMenuTrigger asChild>
        <Button size="icon-sm" variant="ghost" className={className} aria-label="Audio track">
          <AudioLines className="size-5" />
        </Button>
      </DropdownMenuTrigger>
    </Tip>
    <DropdownMenuContent align="end">
      <DropdownMenuLabel>Audio</DropdownMenuLabel>
      {file.audio.map((a, i) => (
        <Choice key={a.index} label={audioLabel(a)} on={i === audioIdx} onSelect={() => onPick(i)} />
      ))}
    </DropdownMenuContent>
  </DropdownMenu>
);

// Where playback goes, the way a music app lists its speakers: this browser,
// each Cast device the daemon sees, and Safari's own AirPlay picker.
export const PlayOnMenu = ({ cast, remote, className }: { cast: Cast; remote: Remote; className?: string }) => {
  const tv = cast.device ?? cast.starting;
  const onTv = tv !== undefined || remote.state === "connected";
  return (
    <DropdownMenu>
      <Tip label={tv ? `Playing on ${tv.name}` : "Play on"}>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" className={className} aria-label="Play on">
            <TvMinimal className="size-5" />
          </Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuLabel>Play on</DropdownMenuLabel>
        <Choice
          label={{ name: "This computer" }}
          icon={<Monitor />}
          on={!onTv}
          onSelect={() => tv && (cast.session?.state === "idle" ? cast.dismiss() : cast.stop())}
        />
        {cast.devices.map((d) => (
          <Choice
            key={d.id}
            label={{ name: d.name }}
            icon={<CastIcon />}
            on={d.id === tv?.id}
            onSelect={() => d.id !== tv?.id && cast.start(d.id)}
          />
        ))}
        {remote.state !== "none" && (
          <>
            <DropdownMenuSeparator />
            <Choice
              label={{ name: "AirPlay…" }}
              icon={<Airplay />}
              on={remote.state === "connected"}
              onSelect={remote.prompt}
            />
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

// Pages of the subtitle menu: the track list, the style summary, and one
// list per style attribute. Panels replace each other in one popover, the
// way a player's settings gear does, rather than fanning out as flyouts.
type Page = "tracks" | "style" | "offset" | "preset" | keyof SubtitleStyle;
const DEPTH: Record<Page, number> = {
  tracks: 0,
  style: 1,
  offset: 1,
  preset: 2,
  size: 2,
  color: 2,
  opacity: 2,
  edge: 2,
  background: 2,
};
const TITLE: Record<Exclude<Page, "tracks" | "offset">, string> = {
  style: "Style",
  preset: "Preset",
  size: "Size",
  color: "Colour",
  opacity: "Brightness",
  edge: "Edge",
  background: "Background",
};

const pct = (n: number) => `${Math.round(n * 100)}%`;
// Seconds the cues are moved by; positive shows them later.
const OFFSET_STEP = 0.1;
const signed = (s: number) => `${s > 0 ? "+" : s < 0 ? "\u2212" : ""}${Math.abs(s).toFixed(1)} s`;
// Until the viewer nudges it, the track runs as the daemon timed it.
const timing = ({ offset, manual }: { offset: number; manual: number }) =>
  manual !== 0 ? signed(offset) : offset === 0 ? "auto" : `${signed(offset)} · auto`;
// The ratios the daemon tries, named by the framerates behind them.
const FPS: [number, string][] = [
  [23.976 / 24, "24 → 23.976 fps"],
  [24 / 23.976, "23.976 → 24 fps"],
  [23.976 / 25, "25 → 23.976 fps"],
  [25 / 23.976, "23.976 → 25 fps"],
  [24 / 25, "25 → 24 fps"],
  [25 / 24, "24 → 25 fps"],
];
const rateLabel = (rate: number) => FPS.find(([r]) => Math.abs(r - rate) < 1e-6)?.[1] ?? `×${rate.toFixed(4)}`;
const labelOf = <V,>(options: Option<V>[], value: V, fallback: string) =>
  options.find((o) => o.value === value)?.label ?? fallback;

// While a TV shows the file, the style menu edits the TV's own style (the
// daemon keeps it) and picks the SDR or HDR set by the TV's screen, not this one.
export type Tv = { device: CastDevice; set: (o: CastSubtitles) => void };

export const SubtitleMenu = ({
  file,
  subs,
  prefs,
  onPrefs,
  tv,
  className,
}: {
  file: MediaFile;
  subs: ReturnType<typeof useSubtitles>;
  prefs: Prefs;
  onPrefs: (patch: Partial<Prefs>) => void;
  tv?: Tv;
  className?: string;
}) => {
  const [nav, setNav] = useState<{ page: Page; dir: 1 | -1 }>({ page: "tracks", dir: 1 });
  const go = (page: Page) => setNav((n) => ({ page, dir: DEPTH[page] >= DEPTH[n.page] ? 1 : -1 }));
  const content = useRef<HTMLDivElement>(null);
  // A swapped-in panel unmounts the focused row; land on its first row so
  // arrow keys keep working.
  useEffect(() => {
    if (nav.page !== "tracks") content.current?.querySelector<HTMLElement>("[role^=menuitem]")?.focus();
  }, [nav.page]);

  // Edits go to the set in effect right now, so the picture shows the result.
  const hdr = tv ? tv.device.caps?.hdr === true && file.video?.hdr !== undefined : subs.hdr;
  const saved = tv
    ? subtitleStyle(hdr ? tv.device.subtitles?.styleHdr : tv.device.subtitles?.style)
    : hdr
      ? prefs.subtitlesHdr
      : prefs.subtitles;
  const style: SubtitleStyle = { ...(hdr ? DEFAULT_SUBTITLES_HDR : DEFAULT_SUBTITLES), ...saved };
  const setStyle = (s: SubtitleStyle) =>
    tv ? tv.set(hdr ? { styleHdr: s } : { style: s }) : onPrefs(hdr ? { subtitlesHdr: s } : { subtitles: s });
  const set = <K extends keyof SubtitleStyle>(k: K, v: SubtitleStyle[K]) => setStyle({ ...style, [k]: v });
  const preset = presetOf(style, hdr);
  const presetName = preset ? labelOf(SUBTITLE_OPTIONS.preset, preset, "Custom") : "Custom";

  const radios = <K extends keyof SubtitleStyle>(k: K, options: Option<SubtitleStyle[K]>[], swatch?: boolean) =>
    options.map((o) => (
      <Choice
        key={String(o.value)}
        label={{ name: o.label }}
        on={style[k] === o.value}
        swatch={swatch ? String(o.value) : undefined}
        stay
        onSelect={() => set(k, o.value)}
      />
    ));

  const page = nav.page;
  return (
    <DropdownMenu onOpenChange={(open) => !open && setNav({ page: "tracks", dir: 1 })}>
      <Tip label="Subtitles" keys={["c"]}>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon-sm"
            variant="ghost"
            className={cn(className, subs.sub !== undefined && "underline decoration-2 underline-offset-4")}
            aria-label="Subtitles"
          >
            <Captions className="size-5" />
          </Button>
        </DropdownMenuTrigger>
      </Tip>
      <DropdownMenuContent ref={content} align="end" className="w-64 max-h-80 overflow-y-auto">
        <div
          key={page}
          className={cn(
            "animate-in fade-in-0 duration-150",
            nav.dir > 0 ? "slide-in-from-right-2" : "slide-in-from-left-2",
          )}
        >
          {page === "tracks" && (
            <>
              <DropdownMenuLabel>Subtitles</DropdownMenuLabel>
              <Choice label={{ name: "Off" }} on={subs.sub === undefined} onSelect={() => subs.setSub(undefined)} />
              {subs.offered.map((s) => (
                <Choice
                  key={s.id}
                  label={trackLabel(s, subs.offered)}
                  on={subs.sub === s.id}
                  onSelect={() => subs.setSub(s.id)}
                />
              ))}
              {!subs.all && subs.offered.length < file.subtitles.length && (
                <DropdownMenuItem onSelect={(e) => (e.preventDefault(), subs.showAll())}>
                  All languages ({file.subtitles.length})
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <Row label="Style" value={presetName} onSelect={() => go("style")} />
              {subs.sub !== undefined && <Row label="Timing" value={timing(subs)} onSelect={() => go("offset")} />}
            </>
          )}
          {page === "offset" && (
            <>
              <Back label={`Timing · ${timing(subs)}`} onSelect={() => go("tracks")} />
              <DropdownMenuItem onSelect={(e) => (e.preventDefault(), subs.setManual(subs.manual - OFFSET_STEP))}>
                <Minus />
                Show earlier
                <span className="ml-auto pl-4 text-xs text-muted-foreground">−{Math.round(OFFSET_STEP * 1000)} ms</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={(e) => (e.preventDefault(), subs.setManual(subs.manual + OFFSET_STEP))}>
                <Plus />
                Show later
                <span className="ml-auto pl-4 text-xs text-muted-foreground">+{Math.round(OFFSET_STEP * 1000)} ms</span>
              </DropdownMenuItem>
              {(subs.auto !== 0 || subs.rate !== 1) && (
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                  {[
                    subs.rate !== 1 ? rateLabel(subs.rate) : undefined,
                    subs.manual !== 0 ? `auto ${signed(subs.auto)} · you ${signed(subs.manual)}` : undefined,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </DropdownMenuLabel>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={subs.manual === 0} onSelect={() => subs.setManual(0)}>
                {subs.auto !== 0 || subs.rate !== 1 ? "Reset to auto" : "Reset"}
              </DropdownMenuItem>
            </>
          )}
          {page === "style" && (
            <>
              <Back label={hdr ? "Style · HDR" : "Style"} onSelect={() => go("tracks")} />
              <Row label="Preset" value={presetName} onSelect={() => go("preset")} />
              <DropdownMenuSeparator />
              <Row
                label="Size"
                value={labelOf(SUBTITLE_OPTIONS.size, style.size, pct(style.size))}
                onSelect={() => go("size")}
              />
              <Row
                label="Colour"
                value={labelOf(SUBTITLE_OPTIONS.color, style.color, style.color)}
                swatch={style.color}
                onSelect={() => go("color")}
              />
              <Row
                label="Edge"
                value={labelOf(SUBTITLE_OPTIONS.edge, style.edge, style.edge)}
                onSelect={() => go("edge")}
              />
              <Row
                label="Background"
                value={labelOf(SUBTITLE_OPTIONS.background, style.background, style.background)}
                onSelect={() => go("background")}
              />
              <Row label="Brightness" value={pct(style.opacity)} onSelect={() => go("opacity")} />
            </>
          )}
          {page !== "tracks" && page !== "style" && page !== "offset" && (
            <>
              <Back label={TITLE[page]} onSelect={() => go("style")} />
              {page === "preset" &&
                SUBTITLE_OPTIONS.preset.map((p) => (
                  <Choice
                    key={p.value}
                    label={{ name: p.label }}
                    on={preset === p.value}
                    stay
                    onSelect={() => setStyle(presetStyle(p.value, hdr))}
                  />
                ))}
              {page === "size" && radios("size", SUBTITLE_OPTIONS.size)}
              {page === "color" && radios("color", SUBTITLE_OPTIONS.color, true)}
              {page === "edge" && radios("edge", SUBTITLE_OPTIONS.edge)}
              {page === "background" && radios("background", SUBTITLE_OPTIONS.background)}
              {page === "opacity" && radios("opacity", SUBTITLE_OPTIONS.opacity)}
            </>
          )}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
