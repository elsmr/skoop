import { Captions, Minus, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useShallow } from "zustand/react/shallow";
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
import type { useSubtitles } from "@/player/useSubtitles";
import {
  DEFAULT_SUBTITLES,
  DEFAULT_SUBTITLES_HDR,
  type Option,
  setPrefs,
  usePrefs,
  presetOf,
  presetStyle,
  SUBTITLE_OPTIONS,
  type SubtitleStyle,
  subtitleStyle,
} from "@/prefs";

import { Back, Choice, Row, SubtitleTracks } from "@/player/Menus";
import type { CastDevice, CastSubtitles, MediaFile } from "@skoop/contract";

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
  tv,
  className,
}: {
  file: MediaFile;
  subs: ReturnType<typeof useSubtitles>;
  tv?: Tv;
  className?: string;
}) => {
  const prefs = usePrefs(useShallow((p) => ({ subtitles: p.subtitles, subtitlesHdr: p.subtitlesHdr })));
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
    tv ? tv.set(hdr ? { styleHdr: s } : { style: s }) : setPrefs(hdr ? { subtitlesHdr: s } : { subtitles: s });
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
