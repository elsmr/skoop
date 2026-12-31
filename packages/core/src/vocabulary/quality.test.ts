import { expect, test } from "bun:test";
import type { Release } from "@skoop/contract";
import { BUILTINS, layer, namedProfile, rank, resolveProfile, score } from "./quality";

const { uhd, hd, compact } = BUILTINS;

// size for a 120-minute movie at the given Mbps
const rel = (title: string, mbps: number, seeders = 50, runtimeMin = 120): Release => ({
  indexer: "t",
  title,
  sizeBytes: (mbps * 1e6 * runtimeMin * 60) / 8,
  seeders,
});
const movie = { minutes: 120 };

test("uhd: 2160p WEB-DL beats 1080p; hd: the reverse", () => {
  const releases = [
    rel("Harbor.Lights.2017.2160p.WEB-DL.HDR.x265", 18),
    rel("Harbor.Lights.2017.1080p.WEB-DL.x265", 8),
  ];
  expect(rank({ profile: uhd, ...movie, releases })[0]?.parsed.resolution).toBe("2160p");
  expect(rank({ profile: hd, ...movie, releases })[0]?.parsed.resolution).toBe("1080p");
});

test("bitrate windows are per resolution, in Mbps, and higher inside the window scores more", () => {
  expect(score({ profile: uhd, ...movie, release: rel("H.2017.2160p.WEB-DL", 15.6) }).rejected).toBeUndefined();
  expect(score({ profile: uhd, ...movie, release: rel("H.2017.2160p.REMUX", 80) }).rejected).toMatch(/Mbps > 60/);
  expect(score({ profile: uhd, ...movie, release: rel("H.2017.1080p.WEB-DL", 30) }).rejected).toMatch(/Mbps > 25/);
  expect(score({ profile: uhd, ...movie, release: rel("H.2017.1080p.WEB-DL", 1) }).rejected).toMatch(/Mbps < 2/);
  const lo = score({ profile: uhd, ...movie, release: rel("H.2017.1080p.WEB-DL", 5) }).score;
  const hi = score({ profile: uhd, ...movie, release: rel("H.2017.1080p.WEB-DL", 15) }).score;
  expect(hi).toBeGreaterThan(lo);
  expect(hi - lo).toBeLessThan(100);
});

test("hdr order: uhd prefers hdr10 over dv-only; a list without dv rejects dv-only", () => {
  const hdr = score({ profile: uhd, ...movie, release: rel("H.2017.2160p.WEB-DL.HDR10.x265", 18) });
  const dv = score({ profile: uhd, ...movie, release: rel("H.2017.2160p.WEB-DL.DV.x265", 18) });
  const both = score({ profile: uhd, ...movie, release: rel("H.2017.2160p.WEB-DL.DV.HDR10.x265", 18) });
  expect(hdr.score).toBeGreaterThan(both.score);
  expect(both.score).toBeGreaterThan(dv.score);
  const noDv = layer(uhd, { hdr: ["hdr", "dv+hdr", "sdr"] });
  expect(score({ profile: noDv, ...movie, release: rel("H.2017.2160p.WEB-DL.DV.x265", 18) }).rejected).toMatch(
    /dv not in profile/,
  );
});

test("audio: untagged is neutral, wanted or MULTi is a bonus, foreign-only is a penalty", () => {
  const plain = score({ profile: uhd, ...movie, release: rel("H.2017.1080p.WEB-DL.x265", 8) }).score;
  const eng = score({ profile: uhd, ...movie, release: rel("H.2017.1080p.WEB-DL.ENG.ITA.x265", 8) }).score;
  const multi = score({ profile: uhd, ...movie, release: rel("H.2017.MULTi.1080p.WEB-DL.x265", 8) }).score;
  const ita = score({ profile: uhd, ...movie, release: rel("H.2017.1080p.WEB-DL.ITA.x265", 8) });
  expect(eng).toBe(plain + 40);
  expect(multi).toBe(plain + 40);
  expect(ita.score).toBe(plain - 100);
  expect(ita.rejected).toBeUndefined();
});

test("compact rejects 2160p and x264, caps 1080p at 6 Mbps", () => {
  expect(score({ profile: compact, ...movie, release: rel("H.2017.2160p.WEB-DL.x265", 10) }).rejected).toMatch(/2160p/);
  expect(score({ profile: compact, ...movie, release: rel("H.2017.1080p.WEB-DL.x264", 4) }).rejected).toMatch(/x264/);
  expect(score({ profile: compact, ...movie, release: rel("H.2017.1080p.WEB-DL.x265", 8) }).rejected).toMatch(
    /Mbps > 6/,
  );
  expect(score({ profile: compact, ...movie, release: rel("H.2017.1080p.WEB-DL.x265", 4) }).rejected).toBeUndefined();
});

test("a release whose indexer gives no seeder count is acceptable, below the same one with enough; a known low count is not", () => {
  const named = (group: string) => rel(`H.2017.1080p.WEB-DL.x264-${group}`, 8);
  const releases = [
    { ...named("UNKNOWN"), seeders: undefined },
    { ...named("NONE"), seeders: 0 },
    { ...named("FEW"), seeders: 4 },
    { ...named("ENOUGH"), seeders: 5 },
  ];
  const ranked = rank({ profile: uhd, ...movie, releases });
  expect(ranked.filter((s) => !s.rejected).map((s) => s.release.title.split("-").at(-1))).toEqual([
    "ENOUGH",
    "UNKNOWN",
  ]);
  expect(ranked.filter((s) => s.rejected).map((s) => s.rejected)).toEqual(["0 seeders < 5", "4 seeders < 5"]);
});

test("rejects cam, low seeders, reject words", () => {
  expect(score({ profile: uhd, ...movie, release: rel("H.2017.1080p.HDTS", 4) }).rejected).toMatch(/reject word|cam/);
  expect(score({ profile: uhd, ...movie, release: rel("H.2017.1080p.WEB", 8, 1) }).rejected).toMatch(/seeders/);
});

test("a reject word is text, not a pattern; a bitrate window from 0 still gives a score", () => {
  const picky = { ...uhd, reject: ["(", "h.264"], bitrate: { "1080p": { min: 0, max: 25 } } };
  const of = (title: string) => score({ profile: picky, ...movie, release: rel(title, 8) });
  expect(of("H.2017.1080p.WEB.H.264-GRP").rejected).toMatch(/reject word "h.264"/);
  expect(of("H.2017.1080p.WEB.HX264-GRP").rejected).toBeUndefined();
  expect(of("H.2017.1080p.WEB.x264-GRP").score).toBeGreaterThan(0);
});

test("season pack divides size by episode count", () => {
  const pack = rel("Quiet.Signal.S01.1080p.WEB", 80, 50, 45); // 80 Mbps as one episode, 8 as ten
  expect(score({ profile: uhd, minutes: 450, release: pack }).mbps).toBeCloseTo(8, 1);
  expect(score({ profile: uhd, minutes: 450, release: pack }).rejected).toBeUndefined();
});

test("one end of a bitrate window set past the profile's other end moves that one away, so something still fits", () => {
  const at = (bitrate: { min?: number; max?: number }, mbps: number) =>
    score({
      profile: layer(hd, { bitrate: { "1080p": bitrate } }),
      ...movie,
      release: rel("H.2017.1080p.WEB-DL", mbps),
    }).rejected;
  expect(at({ max: 1.5 }, 1.2)).toBeUndefined();
  expect(at({ max: 1.5 }, 1.8)).toMatch(/Mbps/);
  expect(at({ min: 30 }, 35)).toBeUndefined();
  expect(at({ min: 30 }, 20)).toMatch(/Mbps/);
  expect(at({ max: 10 }, 1)).toMatch(/Mbps/);
});

test("layers: named profile ← [quality] keys ← per-kind; bitrate merges per resolution", () => {
  const user = { small: { base: "hd", bitrate: { "1080p": { max: 10 } } } };
  expect(namedProfile("small", user)?.bitrate["1080p"]).toEqual({ min: 2, max: 10 });
  expect(namedProfile("small", user)?.bitrate["720p"]).toEqual(hd.bitrate["720p"]);
  expect(namedProfile("nope", user)).toBeUndefined();
  expect(namedProfile("a", { a: { base: "b" }, b: { base: "a" } })).toBeUndefined();

  const picked = resolveProfile({ profile: "hd", min_seeders: 20, episode: { min_seeders: 1 } }, user, "episode");
  expect(picked.name).toBe("hd");
  expect(picked.profile?.min_seeders).toBe(1);
  expect(picked.profile?.resolutions).toEqual(hd.resolutions);

  const pinned = resolveProfile({ profile: "hd" }, user, "movie", { title: "small", flag: "compact" });
  expect(pinned.name).toBe("small");
  const flagged = resolveProfile({ profile: "hd" }, user, "movie", { flag: "compact" });
  expect(flagged.name).toBe("compact");
  expect(resolveProfile({}, {}, "movie")).toEqual({ name: "compact", profile: compact });
});

test("a profile without a base starts from uhd, whatever the default is", () => {
  expect(namedProfile("mine", { mine: { min_seeders: 1 } })).toEqual({ ...uhd, min_seeders: 1 });
});

test("a profile named like a builtin takes its place, and may start from it", () => {
  expect(namedProfile("compact", { compact: { min_seeders: 1 } })).toEqual({ ...compact, min_seeders: 1 });
  expect(namedProfile("compact", { compact: { base: "compact", min_seeders: 1 } })?.codecs).toEqual(["x265"]);
  expect(namedProfile("mine", { mine: { base: "compact" }, compact: { base: "hd" } })).toEqual(hd);
});

test("uhd-sdr takes no HDR or Dolby Vision; uhd-compact takes small x265 only", () => {
  const rejected = (profile: typeof uhd, tags: string, mbps: number) =>
    score({ profile, ...movie, release: rel(`Harbor.Lights.2017.2160p.WEB-DL.${tags}`, mbps) }).rejected;
  const sdr = BUILTINS["uhd-sdr"];
  expect(rejected(sdr, "x265", 18)).toBeUndefined();
  for (const hdr of ["HDR", "HDR10", "HDR10+", "HDR10Plus", "HDR10P", "HLG", "DV", "DoVi", "DV.HDR", "Dolby.Vision"])
    expect([hdr, rejected(sdr, `${hdr}.x265`, 18)]).toEqual([hdr, expect.stringMatching(/not in profile/)]);
  const small = BUILTINS["uhd-compact"];
  expect(rejected(small, "HDR.x265", 8)).toBeUndefined();
  expect(rejected(small, "HDR.x265", 18)).toMatch(/Mbps/);
  expect(rejected(small, "HDR.x264", 8)).toMatch(/x264/);
});

test("a movie without a source tag is rejected; an episode is not", () => {
  const untagged = rel("H.2017.1080p.x264-GRP", 8);
  expect(score({ profile: uhd, ...movie, kind: "movie", release: untagged }).rejected).toMatch(/no source tag/);
  expect(score({ profile: uhd, ...movie, kind: "episode", release: untagged }).rejected).toBeUndefined();
  expect(
    score({ profile: uhd, ...movie, kind: "movie", release: rel("H.2017.1080p.WEB-DL", 8) }).rejected,
  ).toBeUndefined();
});
