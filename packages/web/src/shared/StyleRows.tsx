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

type Tone = "page" | "panel";
// In the player's panel a row is what has focus, whatever control in it holds it.
const ROW_FOCUS =
  "rounded-md hover:bg-foreground/5 has-focus-visible:bg-accent has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-inset";

// One setting: its name, if it needs one, then the control. The control is the
// row's one focus stop (`data-row` is what up and down move between in the panel).
export const SettingRow = ({ label, tone, children }: { label?: ReactNode; tone: Tone; children: ReactNode }) => (
  <div data-row className={cn("flex min-h-10 items-center gap-3 px-2.5 py-1", tone === "panel" && ROW_FOCUS)}>
    {label && (
      <span className={cn("w-24 shrink-0 text-muted-foreground", tone === "panel" ? "text-body" : "text-meta")}>
        {label}
      </span>
    )}
    <div className="min-w-0 flex-1">{children}</div>
  </div>
);

// A row of a panel that is one button.
export const PANEL_ROW =
  "flex w-full items-center gap-2 rounded-md text-left text-body outline-none hover:bg-foreground/5 focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";
export const PanelButton = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button
    type="button"
    data-row
    onClick={onClick}
    className={cn(PANEL_ROW, "min-h-10 px-2.5 py-1 text-muted-foreground focus-visible:text-foreground")}
  >
    {children}
  </button>
);

const Steps = ({
  label,
  values,
  value,
  show,
  ends,
  tone,
  onChange,
}: {
  label: string;
  values: readonly number[];
  value: number;
  show: (v: number) => string;
  ends?: [ReactNode, ReactNode];
  tone: Tone;
  onChange: (v: number) => void;
}) => (
  <SettingRow label={label} tone={tone}>
    <Stepper
      label={label}
      text={show(value)}
      now={value}
      atMin={stepped(values, value, -1) === value}
      atMax={stepped(values, value, 1) === value}
      ends={ends}
      tone={tone}
      onStep={(by) => onChange(stepped(values, value, by))}
    />
  </SettingRow>
);

// The look on a scrap of picture, drawn with the variables the real cue reads.
const Sample = ({ look, tone }: { look: ReturnType<typeof lookStyle>; tone: Tone }) => {
  const css = cssVars({ ...DEFAULT_SUBTITLES, ...look });
  return (
    <span
      aria-hidden
      className={cn(
        "grid h-8.5 w-full place-items-center text-body font-medium",
        tone === "panel" ? "look-sample rounded-xs" : "sub-preview rounded-sm",
      )}
    >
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
  tone = "page",
  onChange,
  custom,
}: {
  value: SubtitleStyle;
  // Whose defaults and looks: the HDR set is dimmer.
  hdr: boolean;
  tone?: Tone;
  onChange: (s: SubtitleStyle) => void;
  custom?: ReactNode;
}) => {
  const set = (patch: Partial<SubtitleStyle>) => onChange({ ...value, ...patch });
  const reset = () => onChange(hdr ? DEFAULT_SUBTITLES_HDR : DEFAULT_SUBTITLES);
  return (
    <>
      <SettingRow tone={tone}>
        <Segmented
          size="tile"
          tone={tone}
          label={msg.look()}
          value={lookOf(value, hdr)}
          options={SUBTITLE_OPTIONS.look.map((o) => ({
            ...o,
            icon: <Sample tone={tone} look={lookStyle(o.value, hdr)} />,
          }))}
          onChange={(name) => set(lookStyle(name, hdr))}
          className={cn(tone === "panel" && "gap-1.5")}
        />
      </SettingRow>
      <Steps
        tone={tone}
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
        tone={tone}
        label={msg.height()}
        values={SUBTITLE_HEIGHTS}
        value={value.height}
        show={(v) => (v === 0 ? msg.height_lowest() : `+${v}`)}
        onChange={(height) => set({ height })}
      />
      <Steps
        tone={tone}
        label={msg.brightness()}
        values={SUBTITLE_BRIGHTNESS}
        value={value.opacity}
        show={percent}
        onChange={(opacity) => set({ opacity })}
      />
      <SettingRow label={msg.colour()} tone={tone}>
        <Segmented
          size="sm"
          tone={tone}
          label={msg.colour()}
          value={value.color}
          options={SUBTITLE_OPTIONS.color.map((o) => ({ ...o, swatch: o.value }))}
          onChange={(color) => set({ color })}
        >
          {custom}
        </Segmented>
      </SettingRow>
      <SettingRow label={msg.edge()} tone={tone}>
        <Segmented
          size="sm"
          tone={tone}
          label={msg.edge()}
          value={value.edge}
          options={SUBTITLE_OPTIONS.edge}
          onChange={(edge) => set({ edge })}
        />
      </SettingRow>
      <SettingRow label={msg.background()} tone={tone}>
        <Segmented
          size="sm"
          tone={tone}
          label={msg.background()}
          value={value.background}
          options={SUBTITLE_OPTIONS.background}
          onChange={(background) => set({ background })}
        />
      </SettingRow>
      {tone === "panel" ? (
        <PanelButton onClick={reset}>{msg.reset_style()}</PanelButton>
      ) : (
        <Button size="sm" variant="ghost" icon={<RotateCcw />} className="ml-1 text-muted-foreground" onClick={reset}>
          {msg.reset_style()}
        </Button>
      )}
    </>
  );
};
