// WebVTT for HLS: a rendition is the track cut into segments on the video's
// layout, each a complete VTT file whose cue times are absolute (file time)
// and whose X-TIMESTAMP-MAP lifts them by the offset the remux adds to the
// video timeline. A cue spanning a boundary appears in both segments.
import type { Segment } from "@skoop/core";

export type Cue = { start: number; end: number; settings?: string; text: string };

const seconds = (t: string) => t.split(":").reduce((acc, n) => acc * 60 + Number(n), 0);

export const parseVtt = (text: string): Cue[] =>
  text
    .replace(/\r/g, "")
    .split(/\n\n+/)
    .flatMap((block) => {
      const lines = block.split("\n").filter((l) => l.trim() !== "");
      const i = lines.findIndex((l) => l.includes("-->"));
      if (i < 0) return [];
      const [a = "", rest = ""] = (lines[i] ?? "").split("-->").map((x) => x.trim());
      const [b = "", ...settings] = rest.split(/\s+/);
      return [
        {
          start: seconds(a),
          end: seconds(b),
          settings: settings.length ? settings.join(" ") : undefined,
          text: lines.slice(i + 1).join("\n"),
        },
      ];
    });

const clock = (t: number) => {
  const ms = Math.round(t * 1000);
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  const pad = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`;
};

// Cue times multiplied by `rate`, for a track timed against another
// framerate's cut. Timestamps are rewritten in place; cue text, settings and
// styles pass through untouched.
export const scaleVtt = (text: string, rate: number): string =>
  rate === 1
    ? text
    : text.replace(
        /^((?:\d+:)?\d{2}:\d{2}\.\d{3}) --> ((?:\d+:)?\d{2}:\d{2}\.\d{3})/gm,
        (_, a: string, b: string) => `${clock(seconds(a) * rate)} --> ${clock(seconds(b) * rate)}`,
      );

// The cues that show during `seg`, as one VTT segment. MPEGTS is 90 kHz.
export const vttSegment = (cues: Cue[], seg: Segment, offset: number): string => {
  const inside = cues.filter((c) => c.start < seg.end && c.end > seg.start && c.end > c.start);
  const body = inside
    .map((c) => `${clock(c.start)} --> ${clock(c.end)}${c.settings ? ` ${c.settings}` : ""}\n${c.text}`)
    .join("\n\n");
  return `WEBVTT\nX-TIMESTAMP-MAP=MPEGTS:${Math.round(offset * 90_000)},LOCAL:00:00:00.000\n\n${body}${body ? "\n" : ""}`;
};
