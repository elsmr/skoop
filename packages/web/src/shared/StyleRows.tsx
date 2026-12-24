import type { ReactNode } from "react";
import { RotateCcw } from "lucide-react";
import { Button, cn, Segmented, Stepper } from "@skoop/ui";
import {
  cssVars,
  lookOf,
  lookStyle,
  stepped,
  SUBTITLE_BRIGHTNESS,
  SUBTITLE_HEIGHTS,
  SUBTITLE_SIZES,
} from "@skoop/subtitles";
import { m as msg } from "@/paraglide/messages";
import { DEFAULT_SUBTITLES, DEFAULT_SUBTITLES_HDR, SUBTITLE_OPTIONS, type SubtitleStyle } from "@/prefs";
import { percent } from "@/shared/format";

// One setting: its name, then the control. The control is the row's one focus
// stop (`data-row` is what up and down move between in the player's panel).
export const SettingRow = ({ label, children }: { label: ReactNode; children: ReactNode }) => (
  <div data-row className="flex min-h-10 items-center gap-3 px-2.5 py-1">
    <span className="w-24 shrink-0 text-meta text-muted-foreground">{label}</span>
    <div className="min-w-0 flex-1">{children}</div>
  </div>
);

const Steps = ({
  label,
  values,
  value,
  show,
  ends,
  onChange,
}: {
  label: string;
  values: readonly number[];
  value: number;
  show: (v: number) => string;
  ends?: [ReactNode, ReactNode];
  onChange: (v: number) => void;
}) => (
  <SettingRow label={label}>
    <Stepper
      label={label}
      text={show(value)}
      now={value}
      atMin={stepped(values, value, -1) === value}
      atMax={stepped(values, value, 1) === value}
      ends={ends}
      onStep={(by) => onChange(stepped(values, value, by))}
    />
  </SettingRow>
);

// The look on a scrap of picture, drawn with the variables the real cue reads.
const Sample = ({ look }: { look: ReturnType<typeof lookStyle> }) => {
  const css = cssVars({ ...DEFAULT_SUBTITLES, ...look });
  return (
    <span aria-hidden className="sub-preview grid h-8.5 w-full place-items-center rounded-sm text-body font-medium">
      <span
        className="relative z-(--z-raised) rounded-xs px-1.5 leading-snug"
        style={{
          color: css.color,
          background: css.bg,
          textShadow: css.shadow,
          WebkitTextStroke: css.stroke,
          paintOrder: "stroke fill",
        }}
      >
        {msg.style_sample()}
      </span>
    </span>
  );
};

// The whole style of a screen's subtitles, a row to a setting. The player's
// Style tab and the settings page are both this. A look sets colour, edge and
// background only. `custom` adds to the colours (the settings page's picker).
export const StyleRows = ({
  value,
  hdr,
  onChange,
  custom,
}: {
  value: SubtitleStyle;
  // Whose defaults and looks: the HDR set is dimmer.
  hdr: boolean;
  onChange: (s: SubtitleStyle) => void;
  custom?: ReactNode;
}) => {
  const set = (patch: Partial<SubtitleStyle>) => onChange({ ...value, ...patch });
  return (
    <>
      <div data-row className="px-1 pb-1">
        <Segmented
          size="tile"
          label={msg.look()}
          value={lookOf(value, hdr)}
          options={SUBTITLE_OPTIONS.look.map((o) => ({ ...o, icon: <Sample look={lookStyle(o.value, hdr)} /> }))}
          onChange={(name) => set(lookStyle(name, hdr))}
        />
      </div>
      <Steps
        label={msg.size()}
        values={SUBTITLE_SIZES}
        value={value.size}
        show={percent}
        ends={[
          <span key="less" className="text-2xs">
            A
          </span>,
          <span key="more" className="text-title leading-none">
            A
          </span>,
        ]}
        onChange={(size) => set({ size })}
      />
      <Steps
        label={msg.height()}
        values={SUBTITLE_HEIGHTS}
        value={value.height}
        show={(v) => (v === 0 ? msg.height_lowest() : `+${v}`)}
        onChange={(height) => set({ height })}
      />
      <Steps
        label={msg.brightness()}
        values={SUBTITLE_BRIGHTNESS}
        value={value.opacity}
        show={percent}
        onChange={(opacity) => set({ opacity })}
      />
      <SettingRow label={msg.colour()}>
        <Segmented
          size="sm"
          label={msg.colour()}
          value={value.color}
          options={SUBTITLE_OPTIONS.color.map((o) => ({ ...o, swatch: o.value }))}
          onChange={(color) => set({ color })}
          className={cn(!custom && "[&>button]:px-0")}
        >
          {custom}
        </Segmented>
      </SettingRow>
      <SettingRow label={msg.edge()}>
        <Segmented
          size="sm"
          label={msg.edge()}
          value={value.edge}
          options={SUBTITLE_OPTIONS.edge}
          onChange={(edge) => set({ edge })}
        />
      </SettingRow>
      <SettingRow label={msg.background()}>
        <Segmented
          size="sm"
          label={msg.background()}
          value={value.background}
          options={SUBTITLE_OPTIONS.background}
          onChange={(background) => set({ background })}
        />
      </SettingRow>
      <div data-row className="px-1 pt-1">
        <Button
          size="sm"
          variant="ghost"
          icon={<RotateCcw />}
          className="text-muted-foreground"
          onClick={() => onChange(hdr ? DEFAULT_SUBTITLES_HDR : DEFAULT_SUBTITLES)}
        >
          {msg.reset_style()}
        </Button>
      </div>
    </>
  );
};
