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
import { percent } from "@/model";
import { m as msg } from "@/paraglide/messages";
import { audioLabel, type Label } from "@/player/labels";
import { preferred, trackLabel } from "@/player/subtitles";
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

// `trigger` replaces the player's icon button, for a page that shows the
// chosen track as text.
export const AudioMenu = ({
  file,
  audioIdx,
  onPick,
  className,
  trigger,
}: {
  file: MediaFile;
  audioIdx: number;
  onPick: (i: number) => void;
  className?: string;
  trigger?: React.ReactNode;
}) => (
  <DropdownMenu>
    {trigger ? (
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
    ) : (
      <Tip label={msg.audio_track()}>
        <DropdownMenuTrigger asChild>
          <Button size="icon-sm" variant="ghost" className={className} aria-label={msg.audio_track()}>
            <AudioLines className="size-5" />
          </Button>
        </DropdownMenuTrigger>
      </Tip>
    )}
    <DropdownMenuContent align={trigger ? "start" : "end"}>
      <DropdownMenuLabel>{msg.audio()}</DropdownMenuLabel>
      {file.audio.map((a, i) => (
        <Choice key={a.index} label={audioLabel(a)} on={i === audioIdx} onSelect={() => onPick(i)} />
      ))}
    </DropdownMenuContent>
  </DropdownMenu>
);

// Where playback goes, the way a music app lists its speakers: this browser,
// each Cast device the daemon sees, and Safari's own AirPlay picker.
// `trigger` replaces the icon button: the remote opens it from its status line.
export const PlayOnMenu = ({
  cast,
  remote,
  className,
  trigger,
}: {
  cast: Cast;
  remote: Remote;
  className?: string;
  trigger?: React.ReactNode;
}) => {
  const tv = cast.device ?? cast.starting;
  const onTv = tv !== undefined || remote.state === "connected";
  return (
    <DropdownMenu>
      {trigger ? (
        <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      ) : (
        <Tip label={msg.play_on_menu()}>
          <DropdownMenuTrigger asChild>
            <Button size="icon-sm" variant="ghost" className={className} aria-label={msg.play_on_menu()}>
              <TvMinimal className="size-5" />
            </Button>
          </DropdownMenuTrigger>
        </Tip>
      )}
      <DropdownMenuContent align={trigger ? "center" : "end"} className="min-w-56">
        <DropdownMenuLabel>{msg.play_on_menu()}</DropdownMenuLabel>
        <Choice
          label={{ name: msg.this_computer() }}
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

// Off, the offered tracks, and the way to the rest.
const SubtitleTracks = ({
  file,
  sub,
  offered,
  all,
  onPick,
  onShowAll,
}: {
  file: MediaFile;
  sub: string | undefined;
  offered: MediaFile["subtitles"];
  all: boolean;
  onPick: (id: string | undefined) => void;
  onShowAll: () => void;
}) => (
  <>
    <DropdownMenuLabel>{msg.subtitles()}</DropdownMenuLabel>
    <Choice label={{ name: msg.off() }} on={sub === undefined} onSelect={() => onPick(undefined)} />
    {offered.map((s) => (
      <Choice key={s.id} label={trackLabel(s, offered)} on={sub === s.id} onSelect={() => onPick(s.id)} />
    ))}
    {!all && offered.length < file.subtitles.length && (
      <DropdownMenuItem onSelect={(e) => (e.preventDefault(), onShowAll())}>
        {msg.all_languages({ count: file.subtitles.length })}
      </DropdownMenuItem>
    )}
  </>
);

// The track list alone, for picking before playback starts.
export const SubtitleTrackMenu = ({
  file,
  languages,
  sub,
  onPick,
  trigger,
}: {
  file: MediaFile;
  languages: string[];
  sub: string | undefined;
  onPick: (id: string | undefined) => void;
  trigger: React.ReactNode;
}) => {
  const wanted = preferred(file, languages);
  const [all, setAll] = useState(wanted.length === 0);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-80 w-64 overflow-y-auto">
        <SubtitleTracks
          file={file}
          sub={sub}
          offered={all ? file.subtitles : wanted}
          all={all}
          onPick={onPick}
          onShowAll={() => setAll(true)}
        />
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
const TITLE: Record<Exclude<Page, "tracks" | "offset">, () => string> = {
  style: msg.style,
  preset: msg.preset,
  size: msg.size,
  color: msg.colour,
  opacity: msg.brightness,
  edge: msg.edge,
  background: msg.background,
};

// Seconds the cues are moved by; positive shows them later.
const OFFSET_STEP = 0.1;
const signed = (s: number) => `${s > 0 ? "+" : s < 0 ? "\u2212" : ""}${Math.abs(s).toFixed(1)} s`;
// Until the viewer nudges it, the track runs as the daemon timed it.
const timing = ({ offset, manual }: { offset: number; manual: number }) =>
  manual !== 0 ? signed(offset) : offset === 0 ? msg.auto() : `${signed(offset)} · ${msg.auto()}`;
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
  const presetName = preset ? labelOf(SUBTITLE_OPTIONS.preset, preset, msg.custom()) : msg.custom();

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
      <Tip label={msg.subtitles()} keys={["c"]}>
        <DropdownMenuTrigger asChild>
          <Button
            size="icon-sm"
            variant="ghost"
            className={cn(className, subs.sub !== undefined && "underline decoration-2 underline-offset-4")}
            aria-label={msg.subtitles()}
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
              <SubtitleTracks
                file={file}
                sub={subs.sub}
                offered={subs.offered}
                all={subs.all}
                onPick={subs.setSub}
                onShowAll={subs.showAll}
              />
              <DropdownMenuSeparator />
              <Row label={msg.style()} value={presetName} onSelect={() => go("style")} />
              {subs.sub !== undefined && (
                <Row label={msg.timing()} value={timing(subs)} onSelect={() => go("offset")} />
              )}
            </>
          )}
          {page === "offset" && (
            <>
              <Back label={`${msg.timing()} · ${timing(subs)}`} onSelect={() => go("tracks")} />
              <DropdownMenuItem onSelect={(e) => (e.preventDefault(), subs.setManual(subs.manual - OFFSET_STEP))}>
                <Minus />
                {msg.show_earlier()}
                <span className="ml-auto pl-4 text-xs text-muted-foreground">−{Math.round(OFFSET_STEP * 1000)} ms</span>
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={(e) => (e.preventDefault(), subs.setManual(subs.manual + OFFSET_STEP))}>
                <Plus />
                {msg.show_later()}
                <span className="ml-auto pl-4 text-xs text-muted-foreground">+{Math.round(OFFSET_STEP * 1000)} ms</span>
              </DropdownMenuItem>
              {(subs.auto !== 0 || subs.rate !== 1) && (
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
                  {[
                    subs.rate !== 1 ? rateLabel(subs.rate) : undefined,
                    subs.manual !== 0
                      ? msg.timing_auto_you({ auto: signed(subs.auto), you: signed(subs.manual) })
                      : undefined,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </DropdownMenuLabel>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={subs.manual === 0} onSelect={() => subs.setManual(0)}>
                {subs.auto !== 0 || subs.rate !== 1 ? msg.reset_to_auto() : msg.reset()}
              </DropdownMenuItem>
            </>
          )}
          {page === "style" && (
            <>
              <Back label={hdr ? `${msg.style()} · HDR` : msg.style()} onSelect={() => go("tracks")} />
              <Row label={msg.preset()} value={presetName} onSelect={() => go("preset")} />
              <DropdownMenuSeparator />
              <Row
                label={msg.size()}
                value={labelOf(SUBTITLE_OPTIONS.size, style.size, percent(style.size))}
                onSelect={() => go("size")}
              />
              <Row
                label={msg.colour()}
                value={labelOf(SUBTITLE_OPTIONS.color, style.color, style.color)}
                swatch={style.color}
                onSelect={() => go("color")}
              />
              <Row
                label={msg.edge()}
                value={labelOf(SUBTITLE_OPTIONS.edge, style.edge, style.edge)}
                onSelect={() => go("edge")}
              />
              <Row
                label={msg.background()}
                value={labelOf(SUBTITLE_OPTIONS.background, style.background, style.background)}
                onSelect={() => go("background")}
              />
              <Row label={msg.brightness()} value={percent(style.opacity)} onSelect={() => go("opacity")} />
            </>
          )}
          {page !== "tracks" && page !== "style" && page !== "offset" && (
            <>
              <Back label={TITLE[page]()} onSelect={() => go("style")} />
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
