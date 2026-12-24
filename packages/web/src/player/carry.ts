import { create } from "zustand";
import { isCommentary } from "@/player/labels";
import { langCode } from "@/shared/languages";
import type { MediaFile, Stream, SubtitleTrack } from "@skoop/contract";

// What carries on from one episode to the next, for as long as the player is
// open: how it sounds, and the tracks picked by hand. A track is remembered by
// what it is, since the next file numbers its own differently.
type AudioPick = { lang?: string; commentary: boolean };
type SubPick = AudioPick & { sdh: boolean; forced: boolean };
export type Carry = {
  volume: number;
  muted: boolean;
  // The total shows the time left instead.
  left: boolean;
  // The title they were picked in: another one starts from the language preferences.
  imdbId?: string;
  audio?: AudioPick;
  // null is off.
  sub?: SubPick | null;
};
const FRESH: Carry = { volume: 1, muted: false, left: false };
export const useCarry = create<Carry>(() => FRESH);
export const carried = (imdbId: string): Pick<Carry, "audio" | "sub"> => {
  const c = useCarry.getState();
  return c.imdbId === imdbId ? { audio: c.audio, sub: c.sub } : {};
};
export const forget = () => useCarry.setState(FRESH, true);

const audioPick = (t: Pick<Stream | SubtitleTrack, "lang" | "title">): AudioPick => ({
  lang: langCode(t.lang),
  commentary: isCommentary(t),
});
const subPick = (s: SubtitleTrack): SubPick => ({ ...audioPick(s), sdh: s.sdh, forced: s.forced });

const EMPTY = { audio: undefined, sub: undefined };
export const pickedAudio = (imdbId: string, file: MediaFile, i: number) => {
  const a = file.audio[i];
  if (a) useCarry.setState({ ...EMPTY, ...carried(imdbId), imdbId, audio: audioPick(a) });
};
export const pickedSub = (imdbId: string, file: MediaFile, id: string | undefined) => {
  const s = file.subtitles.find((x) => x.id === id);
  if (id === undefined || s) useCarry.setState({ ...EMPTY, ...carried(imdbId), imdbId, sub: s ? subPick(s) : null });
};

// The picks in another file: a track's position, a track's id or null for off;
// undefined when there was no pick or nothing there matches it.
export const carriedAudio = (file: MediaFile, pick: Carry["audio"]) => {
  if (!pick) return undefined;
  const i = file.audio.findIndex((a) => {
    const p = audioPick(a);
    return p.lang === pick.lang && p.commentary === pick.commentary;
  });
  return i < 0 ? undefined : i;
};
export const carriedSub = (file: MediaFile, pick: Carry["sub"]) =>
  pick
    ? file.subtitles.find((s) => {
        const p = subPick(s);
        return (
          p.lang === pick.lang && p.commentary === pick.commentary && p.sdh === pick.sdh && p.forced === pick.forced
        );
      })?.id
    : pick;
