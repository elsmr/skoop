import { ChevronDown } from "lucide-react";
import { m as msg } from "@/paraglide/messages";
import { asText, audioLabel } from "@/player/labels";
import { AudioMenu, SubtitleTrackMenu } from "@/player/Menus";
import { trackLabel } from "@/player/subtitles";
import type { PlayOpts } from "@/routes";
import type { MediaFile } from "@skoop/contract";

// What the player will open with; the viewer changes it here before pressing Play.
export type Picks = Pick<PlayOpts, "audio" | "sub">;

// A value that opens a menu, drawn as text with a caret so it sits in a
// definition list or a sentence.
const PickTrigger = ({ label, ...rest }: { label: string } & React.ComponentProps<"button">) => (
  <button
    type="button"
    {...rest}
    className="inline-flex max-w-full items-center gap-0.5 rounded-sm text-left underline decoration-muted-foreground/40 decoration-dotted underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-1 focus-visible:ring-ring"
  >
    <span className="truncate">{label}</span>
    <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
  </button>
);
// The audio track Play will start with; a menu only when the file offers a choice.
export const AudioPick = ({ file, audio, onPick }: { file: MediaFile; audio: number; onPick: (i: number) => void }) => {
  const label = file.audio[audio] && asText(audioLabel(file.audio[audio]));
  if (!label) return null;
  return file.audio.length > 1 ? (
    <AudioMenu file={file} audioIdx={audio} onPick={onPick} trigger={<PickTrigger label={label} />} />
  ) : (
    <>{label}</>
  );
};
// The subtitle track Play will start with; "Off" is always a choice, so any
// track at all makes it a menu.
export const SubPick = ({
  file,
  languages,
  sub,
  onPick,
}: {
  file: MediaFile;
  languages: string[];
  sub: string | undefined;
  onPick: (id: string | undefined) => void;
}) => {
  if (file.subtitles.length === 0) return null;
  const track = file.subtitles.find((s) => s.id === sub);
  return (
    <SubtitleTrackMenu
      file={file}
      languages={languages}
      sub={track?.id}
      onPick={onPick}
      trigger={<PickTrigger label={track ? trackLabel(track, file.subtitles).name : msg.off()} />}
    />
  );
};
