import { useState } from "react";
import { Segmented, Tooltip, TooltipContent, TooltipTrigger, cn } from "@skoop/ui";
import { m as msg } from "@/paraglide/messages";
import { SUBTITLE_OPTIONS, type SubtitleStyle } from "@/prefs";
import { StyleRows } from "@/shared/StyleRows";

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
  const value = styles[range];
  return (
    <fieldset className="space-y-2">
      <legend className="sr-only">{msg.style()}</legend>
      {/* The switch sits beside the preview, not inside it: .subtitles sets
          opacity, shadow and stroke that would bleed into the buttons. */}
      <div className="relative">
        <div
          className="subtitles sub-preview flex h-44 items-end justify-center rounded-md"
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
      <div>
        <StyleRows
          value={value}
          hdr={range === "hdr"}
          onChange={(v) => onChange(range, v)}
          custom={
            <CustomSwatch
              value={value.color}
              on={!SUBTITLE_OPTIONS.color.some((o) => o.value === value.color)}
              onChange={(color) => onChange(range, { ...value, color })}
            />
          }
        />
      </div>
    </fieldset>
  );
};
