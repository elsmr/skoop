import { expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Probe, SubtitleHit, SubtitleProvider, Target } from "@skoop/contract";
import { subtitlesEnricher } from "./subtitles";
import { okAsync } from "@skoop/std/result";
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
  subtitleTracks: () => okAsync(undefined),
  keyframes: () => okAsync(undefined),
  keyframesFromCues: () => okAsync(undefined),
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
  const en = subtitlesEnricher({ languages: ["en", "nl"], sdh: false }, [provider([hit({})])], noProbe);
  expect(await en.apply(t)).toBeOk({ status: "retry", note: "en:p nl:none" });
  expect(await Bun.file(join(dir, "Harbor Lights (2017).en.srt")).text()).toContain("hi\n");

  const withNl = subtitlesEnricher(
    { languages: ["en", "nl"], sdh: false },
    [provider([hit({ language: "nl", hashMatch: true })])],
    noProbe,
  );
  expect(await withNl.apply(t)).toBeOk({ status: "done", note: "nl:p:hash" });
  expect(await withNl.apply(t)).toBeOk({ status: "skipped", note: "already subtitled" });

  const forUsers = subtitlesEnricher({ languages: ["en"], sdh: false }, [provider([hit({ language: "fr" })])], noProbe);
  expect(await forUsers.apply({ ...t, languages: ["fr", "en"] })).toBeOk({ status: "done", note: "fr:p" });
});

test("enricher: embedded tracks count as present", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ds-sub-"));
  const path = join(dir, "v.mkv");
  await writeFile(path, "");
  const t: Target = { item: { imdbId: "tt0000001", kind: "movie", title: "V", ids: {} }, path, ...target };
  const en = subtitlesEnricher({ languages: ["en"], sdh: false }, [provider([hit({})])], {
    ...noProbe,
    subtitleTracks: () => okAsync([{ lang: "eng", sdh: false }]),
  });
  expect(await en.apply(t)).toBeOk({ status: "skipped", note: "already subtitled" });
});

test("enricher: an sdh track does not stand in for plain, nor plain for sdh", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ds-sub-"));
  const path = join(dir, "v.mkv");
  await writeFile(path, "");
  const t: Target = { item: { imdbId: "tt0000001", kind: "movie", title: "V", ids: {} }, path, ...target };
  const hits = [hit({ id: "plain" }), hit({ id: "sdh", hearingImpaired: true })];
  const embeddedSdh: Probe = { ...noProbe, subtitleTracks: () => okAsync([{ lang: "eng", sdh: true }]) };

  const plainWanted = subtitlesEnricher({ languages: ["en"], sdh: false }, [provider(hits)], embeddedSdh);
  expect(await plainWanted.apply(t)).toBeOk({ status: "done", note: "en:p" });
  expect(await Bun.file(join(dir, "v.en.srt")).exists()).toBe(true);

  const sdhWanted = subtitlesEnricher({ languages: ["en"], sdh: true }, [provider(hits)], noProbe);
  expect(await sdhWanted.apply(t)).toBeOk({ status: "done", note: "en-sdh:p" });
  expect(await Bun.file(join(dir, "v.en.sdh.srt")).exists()).toBe(true);
  expect(await sdhWanted.apply(t)).toBeOk({ status: "skipped", note: "already subtitled" });
});

test("enricher: a user's sdh choice adds to the server default", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ds-sub-"));
  const path = join(dir, "v.mkv");
  await writeFile(path, "");
  const t: Target = { item: { imdbId: "tt0000001", kind: "movie", title: "V", ids: {} }, path, ...target, sdh: [true] };
  const en = subtitlesEnricher(
    { languages: ["en"], sdh: false },
    [provider([hit({ id: "plain" }), hit({ id: "sdh", hearingImpaired: true })])],
    noProbe,
  );
  expect(await en.apply(t)).toBeOk({ status: "done", note: "en:p en-sdh:p" });
  expect(await Bun.file(join(dir, "v.en.srt")).exists()).toBe(true);
  expect(await Bun.file(join(dir, "v.en.sdh.srt")).exists()).toBe(true);
});

test("enricher: a hit labelled en that reads as another language is passed over for the next", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ds-sub-"));
  const path = join(dir, "Small Town Radio S01E02.mkv");
  await writeFile(path, "");
  const srt = (line: string) =>
    Array.from(
      { length: 30 },
      (_, i) =>
        `${i + 1}\n00:00:${String(i).padStart(2, "0")},000 --> 00:00:${String(i).padStart(2, "0")},900\n${line}\n`,
    ).join("\n");
  const bodies: Record<string, string> = {
    ro: srt("Nu vi se reproșează nimic, deci dacă e mai grav, să nu fie."),
    en: srt("What the hell is that? I don't know, but we have to go."),
  };
  const p: SubtitleProvider = {
    name: "p",
    search: () => okAsync([hit({ id: "ro", release: "SiGMA" }), hit({ id: "en", release: "EPSiLON" })]),
    download: (h) => okAsync(new TextEncoder().encode(bodies[h.id] ?? "")),
    test: () => Promise.resolve({ name: "p", ok: true }),
  };
  const t: Target = {
    item: { imdbId: "tt0000032", kind: "series", title: "Small Town Radio", ids: {} },
    path,
    ...target,
  };
  expect(await subtitlesEnricher({ languages: ["en"], sdh: false }, [p], noProbe).apply(t)).toBeOk({
    status: "done",
    note: "en:p",
  });
  expect(await Bun.file(join(dir, "Small Town Radio S01E02.en.srt")).text()).toContain("What the hell");
});
