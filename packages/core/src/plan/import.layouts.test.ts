import { describe, expect, test } from "bun:test";
import { basename } from "node:path";
import type { MediaItem } from "@skoop/contract";
import { planImport } from "./import";
import { templatesFrom } from "../vocabulary/naming";
import { posix } from "../test";

const templates = templatesFrom({ preset: "jellyfin" });
const movies = { root: "/lib/Movies", templates };
const shows = { root: "/lib/Shows", templates };
const movie: MediaItem = { imdbId: "tt0000001", kind: "movie", title: "Harbor Lights", year: 2017, ids: {} };
const show: MediaItem = { imdbId: "tt0000002", kind: "series", title: "Quiet Signal", year: 2020, ids: {} };

const MOVIE = "/lib/Movies/Harbor Lights (2017) [imdbid-tt0000001]";
const SHOW = "/lib/Shows/Quiet Signal (2020) [imdbid-tt0000002]";

const under = (root: string, names: string[]) => names.map((n) => `${root}/${n}`);
const dsts = (plan: ReturnType<typeof planImport>) => plan.moves.map((m) => posix(m.dst)).toSorted();
const skipped = (plan: ReturnType<typeof planImport>) => plan.skipped.map((s) => basename(s.file)).toSorted();

describe("movie layouts", () => {
  test("scene release: video, nfo, sample, proof", () => {
    const rel = "Harbor.Lights.2017.1080p.BluRay.x264-GRP";
    const plan = planImport(
      movies,
      movie,
      rel,
      under(`/dl/${rel}`, [`${rel}.mkv`, `${rel}.nfo`, "Sample/sample.mkv", "Proof/proof.jpg"]),
    );
    expect(dsts(plan)).toEqual([`${MOVIE}/Harbor Lights (2017).mkv`]);
    expect(plan.skipped).toEqual([]);
  });

  test("release-group style: mp4 + jpg + txt + english srt with language suffix", () => {
    const rel = "Harbor Lights (2017) [1080p] [GRP]";
    const plan = planImport(
      movies,
      movie,
      rel,
      under(`/dl/${rel}`, [
        "Harbor.Lights.2017.1080p.GRP.mp4",
        "Harbor.Lights.2017.1080p.GRP.en.srt",
        "www.GRP.jpg",
        "proxies.txt",
      ]),
    );
    expect(dsts(plan)).toEqual([`${MOVIE}/Harbor Lights (2017).en.srt`, `${MOVIE}/Harbor Lights (2017).mp4`]);
  });

  test("subtitles in Subs/ with numbered language names, sdh and forced", () => {
    const rel = "Harbor.Lights.2017.2160p.WEB-GRP";
    const plan = planImport(
      movies,
      movie,
      rel,
      under(`/dl/${rel}`, [
        `${rel}.mkv`,
        "Subs/2_English.srt",
        "Subs/3_English (SDH).srt",
        "Subs/10_French.srt",
        "Subs/English.forced.srt",
        "Subs/Klingon.srt",
      ]),
    );
    expect(dsts(plan)).toEqual([
      `${MOVIE}/Harbor Lights (2017).en.forced.srt`,
      `${MOVIE}/Harbor Lights (2017).en.sdh.srt`,
      `${MOVIE}/Harbor Lights (2017).en.srt`,
      `${MOVIE}/Harbor Lights (2017).fr.srt`,
      `${MOVIE}/Harbor Lights (2017).mkv`,
      `${MOVIE}/Harbor Lights (2017).srt`,
    ]);
  });

  test("Featurettes folder becomes featurettes/ under the movie", () => {
    const rel = "Harbor Lights (2014) + Extras (1080p BluRay x265)";
    const plan = planImport(
      movies,
      movie,
      rel,
      under(`/dl/${rel}`, [
        "Harbor Lights (2017) (1080p).mkv",
        "Featurettes/Making Of.mkv",
        "Featurettes/Deleted Scene 1.mkv",
      ]),
    );
    expect(dsts(plan)).toEqual([
      `${MOVIE}/Harbor Lights (2017).mkv`,
      `${MOVIE}/featurettes/Deleted Scene 1.mkv`,
      `${MOVIE}/featurettes/Making Of.mkv`,
    ]);
  });

  test("two videos at the root: the biggest is the film, the other an extra", () => {
    const rel = "Harbor.Lights.2017.1080p";
    const files = under(`/dl/${rel}`, ["Harbor.Lights.2017.1080p.mkv", "Harbor.Lights.2017.Trailer.mkv"]);
    const sizes = new Map(files.map((f, i) => [f, i === 0 ? 5e9 : 1e8]));
    const plan = planImport(movies, movie, rel, files, (f) => sizes.get(f));
    expect(dsts(plan)).toEqual([
      `${MOVIE}/Harbor Lights (2017).mkv`,
      `${MOVIE}/featurettes/Harbor.Lights.2017.Trailer.mkv`,
    ]);
  });

  test("loose file in the library root", () => {
    const plan = planImport(movies, movie, "[ Site.com ] Harbor.Lights.2017.MULTI.1080p.mkv", [
      "/lib/Movies/[ Site.com ] Harbor.Lights.2017.MULTI.1080p.mkv",
    ]);
    expect(dsts(plan)).toEqual([`${MOVIE}/Harbor Lights (2017).mkv`]);
  });

  test("already organized: moves are identity", () => {
    const plan = planImport(movies, movie, "Harbor Lights (2017) [imdbid-tt0000001]", [
      `${MOVIE}/Harbor Lights (2017).mkv`,
      `${MOVIE}/Harbor Lights (2017).en.srt`,
    ]);
    expect(plan.moves.every((m) => posix(m.src) === posix(m.dst))).toBe(true);
  });

  test("already organized: numbered and language-coded subtitles stay put regardless of order", () => {
    const files = under(`${SHOW}/Season 01`, [
      "Quiet Signal S01E01.mkv",
      "Quiet Signal S01E01.3.srt",
      "Quiet Signal S01E01.srt",
      "Quiet Signal S01E01.zh.2.srt",
      "Quiet Signal S01E01.zh.srt",
      "Quiet Signal S01E01.en.srt",
    ]);
    for (const order of [files, files.toReversed()]) {
      const plan = planImport(shows, show, "Quiet Signal (2020) [imdbid-tt0000002]", order);
      expect(plan.skipped).toEqual([]);
      expect(plan.moves.filter((m) => posix(m.src) !== posix(m.dst))).toEqual([]);
    }
  });
});

describe("show layouts", () => {
  test("season pack with per-episode Subs folders (GRP style)", () => {
    const rel = "Quiet.Signal.S01.1080p.WEBRip.x265[halden]";
    const plan = planImport(
      shows,
      show,
      rel,
      under(`/dl/${rel}`, [
        "Quiet.Signal.S01E01.1080p.WEBRip.x265-GRP.mkv",
        "Quiet.Signal.S01E02.1080p.WEBRip.x265-GRP.mkv",
        "Subs/Quiet.Signal.S01E01.1080p.WEBRip.x265-GRP/2_English.srt",
        "Subs/Quiet.Signal.S01E01.1080p.WEBRip.x265-GRP/21_Portuguese.srt",
        "Subs/Quiet.Signal.S01E02.1080p.WEBRip.x265-GRP/2_English.srt",
        "GRP.txt",
      ]),
    );
    expect(dsts(plan)).toEqual([
      `${SHOW}/Season 01/Quiet Signal S01E01.en.srt`,
      `${SHOW}/Season 01/Quiet Signal S01E01.mkv`,
      `${SHOW}/Season 01/Quiet Signal S01E01.pt.srt`,
      `${SHOW}/Season 01/Quiet Signal S01E02.en.srt`,
      `${SHOW}/Season 01/Quiet Signal S01E02.mkv`,
    ]);
    expect(plan.skipped).toEqual([]);
  });

  test("season pack with language-named subtitle folders and episode-named srts", () => {
    const rel = "Quiet.Signal.2009.S03.Season.3.PROPER.1080p.BluRay.x264-GRP [grp]";
    const plan = planImport(
      shows,
      show,
      rel,
      under(`/dl/${rel}`, [
        "Quiet.Signal.S03E09.1080p.BluRay.x264-GRP.mkv",
        "Subs-French/Quiet.Signal.S03E09.1080p.BluRay.x264-GRP.srt",
        "Subs-English/Quiet.Signal.S03E09.1080p.BluRay.x264-GRP.srt",
        "team.jpg",
      ]),
    );
    expect(dsts(plan)).toEqual([
      `${SHOW}/Season 03/Quiet Signal S03E09.en.srt`,
      `${SHOW}/Season 03/Quiet Signal S03E09.fr.srt`,
      `${SHOW}/Season 03/Quiet Signal S03E09.mkv`,
    ]);
  });

  test("fan-encoded season with Featurettes and readme junk", () => {
    const rel = "Quiet Signal Season 6  [1080p x265 10bit Joy]";
    const plan = planImport(
      shows,
      show,
      rel,
      under(`/dl/${rel}`, [
        "Quiet Signal S06E05 Laws of Robotics  [1080p x265 10bit Joy].mkv",
        "Featurettes/Quiet Signal S06 - Gag Reel.mkv",
        "Featurettes/Quiet Signal Trivia.mkv",
        "Encoded by Joy.txt",
        "folder.jpg",
      ]),
    );
    expect(dsts(plan)).toEqual([
      `${SHOW}/Season 06/Quiet Signal S06E05.mkv`,
      `${SHOW}/featurettes/Quiet Signal S06 - Gag Reel.mkv`,
      `${SHOW}/featurettes/Quiet Signal Trivia.mkv`,
    ]);
  });

  test("Plex-style pack: Show (Year) - S02E01 - Title (quality).mkv", () => {
    const rel = "Quiet Quest (2020) Season 2 S02 (1080p ATVP WEB-DL x265 grp)";
    const plan = planImport(
      shows,
      show,
      rel,
      under(`/dl/${rel}`, [
        "Quiet Quest (2020) - S02E01 - Titans Rift (1080p ATVP WEB-DL x265 grp).mkv",
        "Quiet Quest (2020) - S02E02 - Grouchy Goat (1080p).mkv",
      ]),
    );
    expect(dsts(plan)).toEqual([
      `${SHOW}/Season 02/Quiet Signal S02E01.mkv`,
      `${SHOW}/Season 02/Quiet Signal S02E02.mkv`,
    ]);
  });

  test("single episode folder with sample dir and nfo", () => {
    const rel = "Quiet.Signal.S02E06.DV.HDR.2160p.WEB.H265-GRP[HLD]";
    const plan = planImport(
      shows,
      show,
      rel,
      under(`/dl/${rel}`, [
        "quiet.signal.s02e06.dv.hdr.2160p.web.h265-grp.mkv",
        "Sample/quiet.signal.s02e06-sample.mkv",
        "quiet.signal.s02e06.nfo",
        "[HLD]Downloaded from.txt",
      ]),
    );
    expect(dsts(plan)).toEqual([`${SHOW}/Season 02/Quiet Signal S02E06.mkv`]);
  });

  test("loose episode file in the shows root", () => {
    const plan = planImport(shows, show, "the.quiet.signal.s02e02.1080p.web.h264-grp[halden.example].mkv", [
      "/lib/Shows/the.quiet.signal.s02e02.1080p.web.h264-grp[halden.example].mkv",
    ]);
    expect(dsts(plan)).toEqual([`${SHOW}/Season 02/Quiet Signal S02E02.mkv`]);
  });

  test("subtitle-only leftover folder (videos moved earlier) still resolves", () => {
    const rel = "Quiet.Signal.2009.S03.Season.3.PROPER.1080p.BluRay.x264-GRP [grp]";
    const plan = planImport(
      shows,
      show,
      rel,
      under(`/dl/${rel}`, ["Subs-French/Quiet.Signal.S03E09.1080p.BluRay.x264-GRP.srt", "team.jpg"]),
    );
    expect(dsts(plan)).toEqual([`${SHOW}/Season 03/Quiet Signal S03E09.fr.srt`]);
  });

  test("extras-only leftover folder still resolves", () => {
    const plan = planImport(movies, movie, "Harbor Lights (2017) + Extras", ["/dl/x/Featurettes/Making Of.mkv"]);
    expect(dsts(plan)).toEqual([`${MOVIE}/featurettes/Making Of.mkv`]);
  });

  test("multi-episode file", () => {
    const plan = planImport(shows, show, "Quiet.Signal.S01.720p", [
      "/dl/Quiet.Signal.S01.720p/Quiet.Signal.S01E01-E02.720p.mkv",
    ]);
    expect(dsts(plan)).toEqual([`${SHOW}/Season 01/Quiet Signal S01E01-E02.mkv`]);
  });

  test("bare-numbered files inside a season folder", () => {
    const plan = planImport(
      shows,
      show,
      "Quiet Signal Season 4 Mp4 1080p",
      under("/dl/Quiet Signal Season 4 Mp4 1080p", ["01.mp4", "02.mp4", "Episode 3.mp4"]),
    );
    expect(dsts(plan)).toEqual([
      `${SHOW}/Season 04/Quiet Signal S04E01.mp4`,
      `${SHOW}/Season 04/Quiet Signal S04E02.mp4`,
      `${SHOW}/Season 04/Quiet Signal S04E03.mp4`,
    ]);
  });

  test("unresolvable episodes and subtitles are skipped with a reason, never guessed", () => {
    const plan = planImport(
      shows,
      show,
      "Quiet.Signal.S01.1080p",
      under("/dl/Quiet.Signal.S01.1080p", [
        "Quiet.Signal.S01E01.mkv",
        "Bloopers.mkv",
        "Subs/random.srt",
        "Subs/Quiet.Signal.S01E01/2_English.srt",
      ]),
    );
    expect(dsts(plan)).toEqual([
      `${SHOW}/Season 01/Quiet Signal S01E01.en.srt`,
      `${SHOW}/Season 01/Quiet Signal S01E01.mkv`,
    ]);
    expect(skipped(plan)).toEqual(["Bloopers.mkv", "random.srt"]);
  });
});
