import { Badge, cn } from "@skoop/ui";
import { some } from "@/shared/format";
import { m as msg } from "@/paraglide/messages";
import { asText, audioLabel, channels, codecName, uniq } from "@/player/labels";
import type { Stream, MediaFile } from "@skoop/contract";

// The ladder release names use (core: vocabulary/parse.ts resolutionOf);
// width counts too, so a scope master reads as 4K.
const resolution = (v: Stream | undefined) => {
  const px = Math.max(v?.height ?? 0, Math.round(((v?.width ?? 0) * 9) / 16));
  return px === 0
    ? undefined
    : px >= 1600
      ? "4K"
      : px >= 1300
        ? "1440p"
        : px >= 1000
          ? "1080p"
          : px >= 700
            ? "720p"
            : "SD";
};
const HDR: Record<NonNullable<Stream["hdr"]>, string> = {
  dv: "Dolby Vision",
  hdr10: "HDR10",
  hlg: "HLG",
};
const bestAudio = (f: MediaFile) => f.audio.toSorted((a, b) => (b.channels ?? 0) - (a.channels ?? 0))[0];

// One format chip: a boxed short word (4K, HDR, CC). The tooltip carries the
// technical reading, and so does the text a screen reader gets: many skip a
// list item's name.
const Chip = ({ tip, children }: { tip: string; children: React.ReactNode }) => (
  <Badge asChild variant="tag" tip={tip} aria-label={undefined}>
    <li>
      <span aria-hidden>{children}</span>
      <span className="sr-only">{tip}</span>
    </li>
  </Badge>
);

// ffprobe names the object-audio layer in the profile ("Dolby TrueHD + Dolby
// Atmos", "DTS-HD MA + DTS:X"); the codec alone does not say.
const audioWord = (a: Stream) => {
  const p = a.profile ?? "";
  if (/atmos/i.test(p)) return "Atmos";
  if (a.codec === "eac3") return "DD+";
  if (a.codec === "ac3") return "DD";
  if (a.codec.startsWith("dts")) return /dts:x/i.test(p) ? "DTS:X" : /hd ma/i.test(p) ? "DTS-HD" : "DTS";
  return codecName(a.codec);
};
const Audio = ({ a }: { a: Stream }) => (
  <Chip tip={asText(audioLabel(a))}>{uniq([audioWord(a), channels(a.channels)]).join(" ")}</Chip>
);

// What the file plays like, as the chips streaming services show.
export const Facts = ({ f, subs, className }: { f: MediaFile; subs: string[]; className?: string }) => {
  const v = f.video;
  const res = resolution(v);
  const a = bestAudio(f);
  return (
    <ul className={cn("flex flex-wrap items-center gap-x-1.5 gap-y-1.5", className)} aria-label={msg.your_copy()}>
      {v && res && (
        <Chip tip={uniq([v.width && v.height ? `${v.width}×${v.height}` : res, codecName(v.codec)]).join(" · ")}>
          {res === "4K" ? "4K" : res === "SD" ? "SD" : "HD"}
        </Chip>
      )}
      {v?.hdr && <Chip tip={HDR[v.hdr]}>{v.hdr === "dv" ? "Dolby Vision" : "HDR"}</Chip>}
      {a && <Audio a={a} />}
      {subs.length > 0 && <Chip tip={msg.subtitles_list({ list: some(subs, 8) })}>CC</Chip>}
    </ul>
  );
};
