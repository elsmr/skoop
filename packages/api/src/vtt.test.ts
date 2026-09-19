import { expect, test } from "bun:test";
import { parseVtt, scaleVtt, vttSegment } from "./vtt";

const vtt = [
  "WEBVTT",
  "",
  "00:00:04.000 --> 00:00:07.500 line:10%",
  "<i>Up here</i>",
  "",
  "00:00:11.000 --> 00:00:13.000",
  "Straddles the boundary",
  "",
  "00:00:20.000 --> 00:00:21.000",
  "Later",
  "",
].join("\n");

test("parseVtt keeps settings and multi-line text", () => {
  expect(parseVtt(vtt)).toEqual([
    { start: 4, end: 7.5, settings: "line:10%", text: "<i>Up here</i>" },
    { start: 11, end: 13, settings: undefined, text: "Straddles the boundary" },
    { start: 20, end: 21, settings: undefined, text: "Later" },
  ]);
});

test("vttSegment: absolute times, timestamp map from the remux offset, boundary cues in both segments", () => {
  const cues = parseVtt(vtt);
  expect(vttSegment(cues, { start: 0, end: 12 }, 0.084)).toBe(
    [
      "WEBVTT",
      "X-TIMESTAMP-MAP=MPEGTS:7560,LOCAL:00:00:00.000",
      "",
      "00:00:04.000 --> 00:00:07.500 line:10%",
      "<i>Up here</i>",
      "",
      "00:00:11.000 --> 00:00:13.000",
      "Straddles the boundary",
      "",
    ].join("\n"),
  );
  expect(vttSegment(cues, { start: 12, end: 18 }, 0.084)).toContain("Straddles");
  expect(vttSegment(cues, { start: 12, end: 18 }, 0.084)).not.toContain("Up here");
  expect(vttSegment(cues, { start: 30, end: 36 }, 0)).toBe("WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:0,LOCAL:00:00:00.000\n\n");
});

test("scaleVtt multiplies cue times and leaves the rest alone", () => {
  const text = "WEBVTT\n\n00:10:00.000 --> 00:10:02.000 line:10%\nHi\n\n01:00:00.000 --> 01:00:01.000\n<i>Bye</i>\n";
  expect(scaleVtt(text, 1)).toBe(text);
  expect(scaleVtt(text, 0.999)).toBe(
    "WEBVTT\n\n00:09:59.400 --> 00:10:01.398 line:10%\nHi\n\n00:59:56.400 --> 00:59:57.399\n<i>Bye</i>\n",
  );
});
