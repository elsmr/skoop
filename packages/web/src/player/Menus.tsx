import {
  Airplay,
  AudioLines,
  Cast as CastIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  Monitor,
  TvMinimal,
} from "lucide-react";
import { useState } from "react";
import { Tip } from "@/shared/Shortcuts";
import { Button } from "@/shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { m as msg } from "@/paraglide/messages";
import { audioLabel, type Label } from "@/player/labels";
import { offersAll, preferred, trackLabel } from "@/player/subtitles";
import type { Cast } from "@/player/useCast";
import type { Remote } from "@/player/useRemote";
import type { MediaFile } from "@skoop/contract";

// A menu row with a check on the chosen one. `stay` keeps the menu open, for
// rows whose effect is visible behind it.
export const Choice = ({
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
export const Row = ({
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

export const Back = ({ label, onSelect }: { label: string; onSelect: () => void }) => (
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
export const SubtitleTracks = ({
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
  const [all, setAll] = useState(() => offersAll(file, wanted));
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
