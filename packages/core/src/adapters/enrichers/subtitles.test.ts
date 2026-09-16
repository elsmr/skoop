import { expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { okAsync } from "../../result";
import type { Probe, SubtitleHit, SubtitleProvider, Target } from "../../types";
import { subtitlesEnricher } from "./subtitles";
import "../../test";

const hit = (over: Partial<SubtitleHit>): SubtitleHit => ({
  provider: "p",
  id: "x",
  language: "en",
  release: "",
  hearingImpaired: false,
  forced: false,
  hashMatch: false,
  machineTranslated: false,
  ...over,
});

const target = {
  releaseName: "Harbor.Lights.2017.1080p.WEB-GRP",
  originalName: "Harbor.Lights.2017.1080p.WEB-GRP.mkv",
};

const provider = (hits: SubtitleHit[], body = "1\n00:00:01,000 --> 00:00:02,000\nhi\n"): SubtitleProvider => ({
  name: "p",
  search: () => okAsync(hits),
  download: () => okAsync(new TextEncoder().encode(body)),
  test: () => Promise.resolve({ name: "p", ok: true }),
});

const noProbe: Probe = {
  streams: () => okAsync(undefined),
  subtitleLanguages: () => okAsync(undefined),
  keyframes: () => okAsync(undefined),
};

test("enricher: skips when subtitled, writes missing language, retries the rest", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ds-sub-"));
  const path = join(dir, "Harbor Lights (2017).mkv");
  await writeFile(path, "");
  const t: Target = {
    item: { imdbId: "tt0000001", kind: "movie", title: "Harbor Lights", year: 2017, ids: {} },
    path,
    ...target,
  };
  const en = subtitlesEnricher({ languages: ["en", "nl"], sdh: "fallback" }, [provider([hit({})])], noProbe);
  expect(await en.apply(t)).toBeOk({ status: "retry", note: "en:p nl:none" });
  expect(await Bun.file(join(dir, "Harbor Lights (2017).en.srt")).text()).toContain("hi\n");

  const withNl = subtitlesEnricher(
    { languages: ["en", "nl"], sdh: "fallback" },
    [provider([hit({ language: "nl", hashMatch: true })])],
    noProbe,
  );
  expect(await withNl.apply(t)).toBeOk({ status: "done", note: "nl:p:hash" });
  expect(await withNl.apply(t)).toBeOk({ status: "skipped", note: "already subtitled" });
});

test("enricher: embedded tracks count as present", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ds-sub-"));
  const path = join(dir, "v.mkv");
  await writeFile(path, "");
  const t: Target = { item: { imdbId: "tt0000001", kind: "movie", title: "V", ids: {} }, path, ...target };
  const en = subtitlesEnricher({ languages: ["en"], sdh: "fallback" }, [provider([hit({})])], {
    ...noProbe,
    subtitleLanguages: () => okAsync(["eng"]),
  });
  expect(await en.apply(t)).toBeOk({ status: "skipped", note: "already subtitled" });
});
