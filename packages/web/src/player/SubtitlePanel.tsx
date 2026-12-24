import { RotateCcw } from "lucide-react";
import { Button, Segmented, Stepper } from "@skoop/ui";
import { m as msg } from "@/paraglide/messages";
import { Panel, Pick } from "@/player/Panel";
import { trackLabel } from "@/player/subtitles";
import type { useSubtitles } from "@/player/useSubtitles";
import {
  DEFAULT_SUBTITLES,
  DEFAULT_SUBTITLES_HDR,
  setPrefs,
  type SubtitleStyle,
  subtitleStyle,
  usePrefs,
} from "@/prefs";
import { SettingRow, StyleRows } from "@/shared/StyleRows";
import type { CastDevice, CastSubtitles, MediaFile } from "@skoop/contract";

// Seconds the cues are moved by; positive shows them later.
const OFFSET_STEP = 0.1;
const signed = (s: number) => (s === 0 ? msg.in_sync() : `${s > 0 ? "+" : "−"}${Math.abs(s).toFixed(1)} s`);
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

// While a TV shows the file, the style edited is the TV's own (the daemon
// keeps it), its SDR or HDR set picked by the TV's screen, not this one.
export type Tv = { device: CastDevice; set: (o: CastSubtitles) => void };

// The style in effect right now, and how to change it.
export const useSubtitleStyle = (file: MediaFile, hdrHere: boolean, tv?: Tv) => {
  const sdr = usePrefs((p) => p.subtitles);
  const bright = usePrefs((p) => p.subtitlesHdr);
  const hdr = tv ? tv.device.caps?.hdr === true && file.video?.hdr !== undefined : hdrHere;
  const saved = tv
    ? subtitleStyle(hdr ? tv.device.subtitles?.styleHdr : tv.device.subtitles?.style)
    : hdr
      ? bright
      : sdr;
  const style: SubtitleStyle = { ...(hdr ? DEFAULT_SUBTITLES_HDR : DEFAULT_SUBTITLES), ...saved };
  const set = (s: SubtitleStyle) =>
    tv ? tv.set(hdr ? { styleHdr: s } : { style: s }) : setPrefs(hdr ? { subtitlesHdr: s } : { subtitles: s });
  return { hdr, style, set };
};

export type SubtitleTab = "tracks" | "style";

export const SubtitlePanel = ({
  file,
  subs,
  look,
  tab,
  onTab,
  onLeave,
}: {
  file: MediaFile;
  subs: ReturnType<typeof useSubtitles>;
  look: ReturnType<typeof useSubtitleStyle>;
  tab: SubtitleTab;
  onTab: (t: SubtitleTab) => void;
  // The row in use is about to go: focus moves to the one above it.
  onLeave: () => void;
}) => {
  // Until the viewer steps it, the track runs as the daemon timed it.
  const timed = subs.auto !== 0 || subs.rate !== 1;
  return (
    <Panel label={msg.subtitles()}>
      <div data-row className="p-1">
        <Segmented
          size="sm"
          label={msg.subtitles()}
          value={tab}
          onChange={onTab}
          options={[
            { value: "tracks", label: msg.subtitles() },
            { value: "style", label: look.hdr ? `${msg.style()} · HDR` : msg.style() },
          ]}
        />
      </div>
      {tab === "style" ? (
        <StyleRows value={look.style} hdr={look.hdr} onChange={look.set} />
      ) : (
        <>
          <Pick label={{ name: msg.off() }} on={subs.sub === undefined} onPick={() => subs.setSub(undefined)} />
          {subs.offered.map((s) => (
            <Pick
              key={s.id}
              label={trackLabel(s, subs.offered)}
              on={subs.sub === s.id}
              onPick={() => subs.setSub(s.id)}
            />
          ))}
          {!subs.all && subs.offered.length < file.subtitles.length && (
            <Pick
              label={{ name: msg.all_languages({ count: file.subtitles.length }) }}
              on={false}
              onPick={() => (onLeave(), subs.showAll())}
            />
          )}
          {subs.sub !== undefined && (
            <div className="mt-1.5 border-t pt-1.5">
              <SettingRow label={msg.timing()}>
                <Stepper
                  label={msg.timing()}
                  text={signed(subs.offset)}
                  now={subs.offset}
                  ends={[msg.earlier(), msg.later()]}
                  onStep={(by) => subs.setManual(subs.manual + by * OFFSET_STEP)}
                />
              </SettingRow>
              {(timed || subs.manual !== 0) && (
                <div className="flex min-h-10 items-center justify-between gap-3 px-2.5 text-2xs text-muted-foreground">
                  <span>
                    {timed &&
                      [msg.timing_auto_is({ auto: signed(subs.auto) }), subs.rate !== 1 && rateLabel(subs.rate)]
                        .filter(Boolean)
                        .join(" · ")}
                  </span>
                  {subs.manual !== 0 && (
                    <Button
                      data-row
                      size="xs"
                      variant="ghost"
                      icon={<RotateCcw />}
                      onClick={() => (onLeave(), subs.setManual(0))}
                    >
                      {timed ? msg.reset_to_auto() : msg.reset()}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </Panel>
  );
};
