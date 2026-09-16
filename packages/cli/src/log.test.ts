import { expect, test } from "bun:test";
import { format, parseLogfmt } from "./log";

test("logfmt quotes only what needs it and drops empty fields", () => {
  const line = format.logfmt("info", "job.imported", {
    job: 8,
    title: "Quiet Signal S03E06",
    paths: ["/a b/x.mkv", "/a b/x.srt"],
    strategy: "hardlink",
    skipped: [],
    none: undefined,
    empty: "",
    nested: { a: 1 },
  });
  expect(line).toMatch(/^ts=\d{4}-\d{2}-\d{2}T[\d:.]+Z level=info msg=job.imported /);
  expect(line).toContain(` job=8 title="Quiet Signal S03E06" paths="/a b/x.mkv,/a b/x.srt" strategy=hardlink`);
  expect(line).toContain(' nested="{\\"a\\":1}"');
  expect(line).not.toContain("none=");
  expect(line).not.toContain("empty=");
});

test("parseLogfmt reads back a stored line, with or without a journal prefix", () => {
  const line = format.logfmt("warn", "no owner yet", { code: "S3AP-HD2X", url: "http://x:7788/claim?token=S3APHD2X" });
  const rec = parseLogfmt(`Sep 16 10:22:46 host skoop[1]: ${line}`);
  expect(rec?.level).toBe("warn");
  expect(rec?.msg).toBe("no owner yet");
  expect(rec?.fields).toEqual({ code: "S3AP-HD2X", url: "http://x:7788/claim?token=S3APHD2X" });
  expect(parseLogfmt("plain text")).toBeUndefined();
});
