export type Cue = { start: number; end: number; text: string };

// Seconds as "1:23:45", "23:45" or "0:07".
export const clock = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const min = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  return `${h ? `${h}:` : ""}${String(min).padStart(h ? 2 : 1, "0")}:${String(sec).padStart(2, "0")}`;
};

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
