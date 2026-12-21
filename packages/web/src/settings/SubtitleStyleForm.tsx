import { type ReactNode, useState } from "react";
import {
  Disclosure,
  DisclosureContent,
  DisclosureTrigger,
  Segmented,
  Slider,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  cn,
} from "@skoop/ui";
import { m as msg } from "@/paraglide/messages";
import { percent } from "@/shared/format";
import { presetOf, presetStyle, SUBTITLE_OPTIONS, type SubtitleStyle } from "@/prefs";

// One row of the subtitle style form: its name, then the control at the right edge.
const StyleRow = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="flex items-center justify-between gap-3">
    <span className="text-meta text-muted-foreground">{label}</span>
    {children}
  </div>
);

// The last swatch of the colour row: opens the platform picker, and once the
// colour is off the list it wears that colour and reads as the chosen one.
const CustomSwatch = ({ value, on, onChange }: { value: string; on: boolean; onChange: (v: string) => void }) => (
  <label
    aria-label={msg.custom_colour()}
    className={cn(
      "flex min-w-9 cursor-pointer items-center justify-center rounded-full px-3 py-1 has-focus-visible:ring-2 has-focus-visible:ring-ring",
      on && "bg-foreground",
    )}
  >
    <span
      className="size-4 rounded-full border border-scrim/20"
      style={{ background: on ? value : "conic-gradient(#f87171, #facc15, #4ade80, #60a5fa, #c084fc, #f87171)" }} // token-exempt: the any-colour swatch, a user choice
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
          <div aria-hidden className="relative z-(--z-raised)">
            {msg.subtitle_sample()}
          </div>
        </div>
        <Tooltip>
          <TooltipTrigger asChild>
            <div className="absolute right-2 top-2">
              <Segmented
                size="sm"
                tone="picture"
                label={msg.picture()}
                value={range}
                options={[
                  { value: "sdr", label: "SDR" },
                  { value: "hdr", label: "HDR" },
                ]}
                onChange={setRange}
              />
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
      <Disclosure open={open} onOpenChange={setCustomise}>
        <DisclosureTrigger disabled={preset === undefined} className="mt-2 disabled:opacity-100">
          {preset === undefined ? msg.custom() : msg.customise()}
        </DisclosureTrigger>
        <DisclosureContent className="space-y-3 pt-1">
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
          <StyleRow label={msg.brightness()}>
            <Slider
              label={msg.brightness()}
              min={0.5}
              max={1}
              step={0.05}
              value={value.opacity}
              onValueChange={(v) => set("opacity", v)}
              valueText={percent}
              className="ml-auto w-40"
            />
            <span className="w-10 text-right text-meta tabular-nums text-muted-foreground">
              {percent(value.opacity)}
            </span>
          </StyleRow>
        </DisclosureContent>
      </Disclosure>
    </fieldset>
  );
};
