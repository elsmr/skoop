import { expect, test } from "bun:test";
import { toVtt } from "./media";

test("srt becomes vtt: header, dot millis, no cue numbers, tags kept", () => {
  const srt =
    "\uFEFF1\r\n00:01:15,534 --> 00:01:17,660\r\n<i>Hello</i>\r\nworld\r\n\r\n2\r\n00:01:24,334 --> 00:01:25,710\r\nBye\r\n";
  expect(toVtt(srt.replace(/\r\n/g, "\n"), "srt")).toBe(
    "WEBVTT\n\n00:01:15.534 --> 00:01:17.660\n<i>Hello</i>\nworld\n\n00:01:24.334 --> 00:01:25.710\nBye\n",
  );
});

test("ass dialogue is flattened to timed text", () => {
  const ass = [
    "[Script Info]",
    "Title: x",
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    "Dialogue: 0,0:01:15.53,0:01:17.66,Default,,0,0,0,,{\\an8}Hello,\\Nworld",
    "Dialogue: 0,0:01:18.00,0:01:19.00,Default,,0,0,0,,{\\an1\\i1}Low left",
  ].join("\n");
  expect(toVtt(ass, "ass")).toBe(
    "WEBVTT\n\n00:01:15.530 --> 00:01:17.660 line:10%\nHello,\nworld\n\n00:01:18.000 --> 00:01:19.000 align:start\nLow left\n",
  );
});
