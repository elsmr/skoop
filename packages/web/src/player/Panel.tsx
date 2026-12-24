import { Check } from "lucide-react";
import { useIsPresent } from "motion/react";
import * as m from "motion/react-m";
import type { ReactNode } from "react";
import { cn, DUR, KbdCombo, snappy, surface } from "@skoop/ui";
import { keyLabels, listed, native } from "@/keys";
import { m as msg } from "@/paraglide/messages";
import { audioLabel, type Label } from "@/player/labels";
import { PANEL_ROW } from "@/shared/StyleRows";
import type { Cast } from "@/player/useCast";
import type { Remote } from "@/player/useRemote";
import type { MediaFile } from "@skoop/contract";

export type PanelName = "subtitles" | "audio" | "episodes" | "playOn" | "keys";

// The one panel over the controls, at their right end; whatever opens it, it
// looks and moves the same. Up and down go between its `data-row`s (nav.ts).
// On its way out it is inert: another may be coming in, and has the focus.
// However much is in it, it stays clear of the top bar and scrolls.
export const Panel = ({ label, wide, children }: { label: string; wide?: boolean; children: ReactNode }) => (
  <m.section
    data-zone="panel"
    inert={!useIsPresent()}
    // It answers a key: no waiting for the box to settle (Player SETTLE).
    data-flash
    aria-label={label}
    initial={{ opacity: 0, y: 8, scale: 0.98 }}
    animate={{ opacity: 1, y: 0, scale: 1 }}
    exit={{ opacity: 0, transition: { duration: DUR.press } }}
    transition={snappy()}
    className={cn(
      surface,
      "dark border border-foreground/12 bg-popover/96 absolute right-3 bottom-23 z-(--z-raised) max-h-[calc(100%-(--spacing(40)))] w-90 origin-bottom-right overflow-y-auto overscroll-contain p-1.5 max-sm:left-3 max-sm:w-auto sm:right-5",
      wide && "md:w-170",
    )}
  >
    {children}
  </m.section>
);

export const PanelTitle = ({ children }: { children: ReactNode }) => (
  <h2 className="px-2.5 pt-1.5 pb-1 text-body font-semibold">{children}</h2>
);

// One of a list, with a check on the chosen one.
export const Pick = ({
  label,
  on,
  icon,
  onPick,
}: {
  label: Label;
  on: boolean;
  icon?: ReactNode;
  onPick: () => void;
}) => (
  <button
    type="button"
    data-row
    data-current={on ? "" : undefined}
    aria-pressed={on}
    onClick={onPick}
    className={cn(PANEL_ROW, "min-h-10 px-2.5 py-1 [&_svg]:size-4 [&_svg]:shrink-0")}
  >
    <span className="w-4">{on && <Check />}</span>
    {icon}
    <span className="truncate">{label.name}</span>
    {label.detail && <span className="ml-auto pl-4 text-2xs text-muted-foreground">{label.detail}</span>}
  </button>
);

export const AudioPanel = ({
  file,
  audioIdx,
  onPick,
}: {
  file: MediaFile;
  audioIdx: number;
  onPick: (i: number) => void;
}) => (
  <Panel label={msg.audio()}>
    {file.audio.map((a, i) => (
      <Pick key={a.index} label={audioLabel(a)} on={i === audioIdx} onPick={() => onPick(i)} />
    ))}
  </Panel>
);

// Where playback goes, the way a music app lists its speakers: this browser,
// each Cast device the daemon sees, and Safari's own AirPlay picker.
export const PlayOnPanel = ({ cast, remote, onDone }: { cast: Cast; remote: Remote; onDone: () => void }) => {
  const tv = cast.device ?? cast.starting;
  const onTv = tv !== undefined || remote.state === "connected";
  const pick = (run: () => void) => () => {
    onDone();
    run();
  };
  return (
    <Panel label={msg.play_on_menu()}>
      <Pick
        label={{ name: msg.this_computer() }}
        on={!onTv}
        onPick={pick(() => tv && (cast.session?.state === "idle" ? cast.dismiss() : cast.stop()))}
      />
      {cast.devices.map((d) => (
        <Pick
          key={d.id}
          label={{ name: d.name }}
          on={d.id === tv?.id}
          onPick={pick(() => d.id !== tv?.id && cast.start(d.id))}
        />
      ))}
      {remote.state !== "none" && (
        <Pick label={{ name: "AirPlay…" }} on={remote.state === "connected"} onPick={pick(remote.prompt)} />
      )}
    </Panel>
  );
};

export const KeysPanel = () => (
  <Panel wide label={msg.player_shortcuts()}>
    <PanelTitle>{msg.player_shortcuts()}</PanelTitle>
    <dl className="gap-x-8 px-2.5 pb-2 text-meta md:columns-2">
      {/* Whoever reads this has found the last one. */}
      {listed("player")
        .filter((s) => s.id !== "player.help")
        .map((s) => (
          <div key={s.id} className="flex break-inside-avoid items-center justify-between gap-3 py-0.5">
            <dt className="text-muted-foreground">{s.label()}</dt>
            <dd className="flex shrink-0 gap-1">
              {native(s.keys).map((k) => (
                <KbdCombo key={k} keys={keyLabels(k)} />
              ))}
            </dd>
          </div>
        ))}
    </dl>
  </Panel>
);
