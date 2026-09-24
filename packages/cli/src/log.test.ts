import { expect, test } from "bun:test";
import { configureLog, log, withUser } from "@skoop/core";
import { format, parseLogfmt } from "./log";
import { relayTarget, startTelemetry } from "./telemetry";

test("a line logged under a request names its user, across an await", async () => {
  startTelemetry({ name: "skoop-test", version: "0" });
  const lines: Record<string, unknown>[] = [];
  configureLog({ sinks: [(_level, _msg, fields) => lines.push(fields)] });
  await withUser({ "user.id": 1, "user.name": "elias", "skoop.client": "skoop-tv" }, async () => {
    await Bun.sleep(1);
    log.info("inside");
  });
  log.info("outside");
  configureLog({ sinks: [] });
  expect(lines).toEqual([{ "user.id": 1, "user.name": "elias", "skoop.client": "skoop-tv" }, {}]);
});

test("logfmt quotes only what needs it and drops empty fields", () => {
  const line = format.logfmt("info", "download.imported", {
    download: 8,
    title: "Quiet Signal S03E06",
    paths: ["/a b/x.mkv", "/a b/x.srt"],
    strategy: "hardlink",
    skipped: [],
    none: undefined,
    empty: "",
    nested: { a: 1 },
  });
  expect(line).toMatch(/^ts=\d{4}-\d{2}-\d{2}T[\d:.]+Z level=info msg=download.imported /);
  expect(line).toContain(` download=8 title="Quiet Signal S03E06" paths="/a b/x.mkv,/a b/x.srt" strategy=hardlink`);
  expect(line).toContain(' nested="{\\"a\\":1}"');
  expect(line).not.toContain("none=");
  expect(line).not.toContain("empty=");
});

test("parseLogfmt reads back a stored line, with or without a journal prefix", () => {
  const line = format.logfmt("warn", "no owner yet", { code: "S3AP-HD2X", url: "http://x:5700/claim?token=S3APHD2X" });
  const rec = parseLogfmt(`Sep 16 10:22:46 host skoop[1]: ${line}`);
  expect(rec?.level).toBe("warn");
  expect(rec?.msg).toBe("no owner yet");
  expect(rec?.fields).toEqual({ code: "S3AP-HD2X", url: "http://x:5700/claim?token=S3APHD2X" });
  expect(parseLogfmt("plain text")).toBeUndefined();
});

test("the web app's telemetry is relayed where the daemon's own goes, tagged like it", () => {
  expect(relayTarget({})).toBeUndefined();
  expect(
    relayTarget({
      OTEL_EXPORTER_OTLP_ENDPOINT: "http://c:4318/",
      OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: "http://l/logs",
      OTEL_EXPORTER_OTLP_HEADERS: "authorization=k",
      OTEL_RESOURCE_ATTRIBUTES: "service.name=skoop,skoop.worktree=w",
    }),
  ).toEqual({
    traces: "http://c:4318/v1/traces",
    logs: "http://l/logs",
    headers: { authorization: "k" },
    resource: { "skoop.worktree": "w" },
  });
});
