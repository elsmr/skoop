import { beforeEach, expect, test } from "bun:test";
import type { MediaFile, Stream, SubtitleTrack } from "@skoop/contract";
import { carried, carriedAudio, carriedSub, forget, pickedAudio, pickedSub } from "./carry";

const audio = (index: number, lang: string, title?: string): Stream => ({
  index,
  type: "audio",
  codec: "aac",
  lang,
  title,
  default: index === 1,
  forced: false,
});
const sub = (id: string, lang: string, o: Partial<SubtitleTrack> = {}): SubtitleTrack => ({
  id,
  source: "embedded",
  codec: "subrip",
  lang,
  forced: false,
  sdh: false,
  ...o,
});
const file = (tracks: Pick<MediaFile, "audio" | "subtitles">): MediaFile => ({
  key: "S01E01",
  name: "x.mkv",
  container: "mkv",
  size: 1,
  probed: true,
  indexed: true,
  skips: [],
  ...tracks,
});
const one = file({
  audio: [audio(1, "eng"), audio(2, "eng", "Director's Commentary"), audio(3, "ger")],
  subtitles: [sub("e4", "eng"), sub("e5", "eng", { sdh: true }), sub("e6", "dut")],
});
// The same tracks in another order, with the languages in two letters.
const two = file({
  audio: [audio(1, "de"), audio(2, "en"), audio(3, "en", "Commentary by the cast")],
  subtitles: [sub("s0", "nl"), sub("s1", "en", { sdh: true }), sub("s2", "en")],
});
const bare = file({ audio: [audio(1, "fre")], subtitles: [sub("e2", "fre")] });
beforeEach(forget);

test("a pick carries on to the next file by what it is, not by its place", () => {
  pickedAudio("tt1", one, 1);
  pickedSub("tt1", one, "e5");
  expect(carriedAudio(two, carried("tt1").audio)).toBe(2);
  expect(carriedSub(two, carried("tt1").sub)).toBe("s1");
});

test("off carries on as off", () => {
  pickedSub("tt1", one, undefined);
  expect(carriedSub(two, carried("tt1").sub)).toBeNull();
});

test("nothing picked, or nothing like it in the next file, leaves it to the language preferences", () => {
  expect(carriedAudio(two, carried("tt1").audio)).toBeUndefined();
  expect(carriedSub(two, carried("tt1").sub)).toBeUndefined();
  pickedAudio("tt1", one, 2);
  pickedSub("tt1", one, "e6");
  expect(carriedAudio(bare, carried("tt1").audio)).toBeUndefined();
  expect(carriedSub(bare, carried("tt1").sub)).toBeUndefined();
});

test("a pick is of one title: another starts afresh, and picking there does not bring the first one's along", () => {
  pickedAudio("tt1", one, 2);
  expect(carried("tt2")).toEqual({});
  pickedSub("tt2", one, "e6");
  expect(carried("tt2").audio).toBeUndefined();
  expect(carried("tt1")).toEqual({});
});
