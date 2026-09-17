export type Cue = { start: number; end: number; text: string };

// "1:23:45", "23:45" or "90" back to seconds; undefined when it is not a time.
export const unclock = (s: string) => {
  const parts = s.trim().split(":");
  if (parts.length > 3 || !parts.every((p) => /^\d+(\.\d+)?$/.test(p))) return undefined;
  return parts.reduce((acc, n) => acc * 60 + Number(n), 0);
};

export const parseVtt = (text: string): Cue[] =>
  text
    .replace(/\r/g, "")
    .split(/\n\n+/)
    .flatMap((block) => {
      const lines = block.split("\n").filter((l) => l.trim() !== "");
      const i = lines.findIndex((l) => l.includes("-->"));
      if (i < 0) return [];
      const [a = "", b = ""] = (lines[i] ?? "").split("-->").map((x) => x.trim().split(/\s+/)[0] ?? "");
      return [{ start: unclock(a) ?? 0, end: unclock(b) ?? 0, text: lines.slice(i + 1).join("\n") }];
    });
