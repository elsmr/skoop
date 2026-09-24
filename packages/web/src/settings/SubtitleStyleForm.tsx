import { ChevronDown } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Segmented, segmentClass } from "@/shared/ui/segmented";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/shared/ui/tooltip";
import { cn } from "@/shared/utils";
import { m as msg } from "@/paraglide/messages";
import { percent } from "@/shared/format";
import { presetOf, presetStyle, SUBTITLE_OPTIONS, type SubtitleStyle } from "@/prefs";

// One row of the subtitle style form: its name, then the control at the right edge.
const StyleRow = ({ label, htmlFor, children }: { label: string; htmlFor?: string; children: ReactNode }) => (
  <div className="flex items-center justify-between gap-3">
    <label htmlFor={htmlFor} className="text-xs text-muted-foreground">
      {label}
    </label>
    {children}
  </div>
);

// The last swatch of the colour row: opens the platform picker, and once the
// colour is off the list it wears that colour and reads as the chosen one.
const CustomSwatch = ({ value, on, onChange }: { value: string; on: boolean; onChange: (v: string) => void }) => (
  <label
    aria-label={msg.custom_colour()}
    className={cn(
      segmentClass("sm"),
      "cursor-pointer has-focus-visible:ring-1 has-focus-visible:ring-ring",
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

export type Range = "sdr" | "hdr";
// One style for ordinary playback, another for when an HDR picture is on an
// HDR screen; the switch on the preview picks which one is being edited.
export const SubtitleStyleForm = ({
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
      <legend className="sr-only">{msg.style()}</legend>
      {/* The switch sits beside the preview, not inside it: .subtitles sets
          opacity, shadow and stroke that would bleed into the buttons. */}
      <div className="relative">
        <div
          className="subtitles sub-preview flex h-44 items-end justify-center rounded-md pb-5"
          data-hdr={range === "hdr" ? "" : undefined}
        >
          <div aria-hidden className="relative z-10">
            {msg.subtitle_sample()}
          </div>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <div
              role="radiogroup"
              aria-label={msg.picture()}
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
            {msg.hdr_hint()}
          </TooltipContent>
        </Tooltip>
      </div>
      <Segmented
        size="sm"
        label={msg.preset()}
        value={preset}
        options={SUBTITLE_OPTIONS.preset}
        onChange={(v) => onChange(range, presetStyle(v, range === "hdr"))}
      />
      <button
        type="button"
        aria-expanded={open}
        aria-controls="pref-sub-custom"
        disabled={preset === undefined}
        onClick={() => setCustomise((v) => !v)}
        className="flex items-center gap-1 pt-2 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:hover:text-muted-foreground"
      >
        <ChevronDown aria-hidden className={cn("size-3.5 transition-transform", open && "rotate-180")} />
        {preset === undefined ? msg.custom() : msg.customise()}
      </button>
      {open && (
        <div id="pref-sub-custom" className="space-y-3 pt-1">
          <StyleRow label={msg.size()}>
            <Segmented
              size="sm"
              label={msg.size()}
              value={value.size}
              options={SUBTITLE_OPTIONS.size}
              onChange={(v) => set("size", v)}
            />
          </StyleRow>
          <StyleRow label={msg.colour()}>
            <Segmented
              size="sm"
              label={msg.colour()}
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
          </StyleRow>
          <StyleRow label={msg.edge()}>
            <Segmented
              size="sm"
              label={msg.edge()}
              value={value.edge}
              options={SUBTITLE_OPTIONS.edge}
              onChange={(v) => set("edge", v)}
            />
          </StyleRow>
          <StyleRow label={msg.background()}>
            <Segmented
              size="sm"
              label={msg.background()}
              value={value.background}
              options={SUBTITLE_OPTIONS.background}
              onChange={(v) => set("background", v)}
            />
          </StyleRow>
          <StyleRow label={msg.brightness()} htmlFor="pref-sub-opacity">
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
            <span className="w-10 text-right text-xs tabular-nums text-muted-foreground">{percent(value.opacity)}</span>
          </StyleRow>
        </div>
      )}
    </fieldset>
  );
};
