import { expect, test } from "bun:test";
import "@skoop/core/test";
import { disowned, fit, patchOf, pathOf, redacted, target } from "./cast";
import type { MediaFile, Stream } from "@skoop/contract";

const stream = (index: number, codec: string, type: Stream["type"]): Stream => ({
  index,
  type,
  codec,
  default: index === 1,
  forced: false,
});
const file: MediaFile = {
  key: "movie",
  name: "x.mkv",
  container: "matroska",
  size: 1,
  probed: true,
  indexed: true,
  video: stream(0, "hevc", "video"),
  audio: [stream(1, "eac3", "audio"), stream(2, "aac", "audio")],
  subtitles: [],
  skips: [],
};
const path = "/media/tt0000001/movie/hls/master.m3u8?s=abc&audio=1&aac=&access_token=tok";

test("target reads the page's path back", () => {
  const t = target(path);
  expect(t?.imdbId).toBe("tt0000001");
  expect(t?.hls).toBe(true);
  expect(t?.query.get("access_token")).toBe("tok");
  expect(target("/media/tt1/movie/hls/index.m3u8?x")).toBeUndefined();
  expect(target("/etc/passwd")).toBeUndefined();
});

test("fit keeps original audio the TV decodes and refuses video it does not", async () => {
  const t = target(path);
  expect(t).toBeDefined();
  if (!t) return;
  const tv = (codecs: string[]) => ({ codecs, hdr: false });
  const kept = await fit(t, file, "TV", tv(["hevc", "eac3"]));
  expect(kept.map(pathOf)).toBeOk("/media/tt0000001/movie/hls/master.m3u8?s=abc&audio=1&access_token=tok&notext=");
  const remuxed = await fit(t, file, "TV", tv(["hevc", "aac"]));
  expect(remuxed.map((x) => x.query.has("aac"))).toBeOk(true);
  expect(await fit(t, file, "TV", tv(["h264"]))).toBeErr();
  expect((await fit(t, file, "TV", undefined)).map(pathOf)).toBeOk(path);
});

test("disowned names the codec a failed load trusted the TV with", async () => {
  const t = target(path);
  if (!t) return expect.unreachable();
  const tv = { codecs: ["hevc", "eac3"], hdr: false };
  const kept = await fit(t, file, "TV", tv);
  expect(kept.map((x) => disowned(x, file, tv))).toBeOk("eac3");
  expect(disowned(t, file, tv)).toBeUndefined();
  expect(disowned(t, file, undefined)).toBeUndefined();
  expect(kept.map((x) => disowned(x, file, { ...tv, codecs: ["hevc", "aac"] }))).toBeOk(undefined);
});

test("patchOf leaves the view alone for a receiver with nothing loaded", () => {
  expect(patchOf({ mediaSessionId: 1, playerState: "IDLE", currentTime: 0 })).toBeUndefined();
  expect(patchOf({ mediaSessionId: 1, playerState: "IDLE", currentTime: 0, idleReason: "FINISHED" })).toMatchObject({
    state: "idle",
    reason: "finished",
  });
  expect(
    patchOf({ mediaSessionId: 1, playerState: "IDLE", currentTime: 0, idleReason: "ERROR" }, "tv error 104"),
  ).toMatchObject({
    state: "idle",
    reason: "tv error 104",
  });
  expect(patchOf({ mediaSessionId: 1, playerState: "BUFFERING", currentTime: 12 })).toMatchObject({
    state: "buffering",
    time: 12,
  });
  expect(patchOf({ mediaSessionId: 1, playerState: "LOADING", currentTime: 0 })).toMatchObject({ state: "buffering" });
});

test("fit hands a TV that demuxes for itself the file when it decodes picture and sound", async () => {
  const t = target(path);
  if (!t) return expect.unreachable();
  const tv = (codecs: string[]) => ({ codecs, hdr: false, direct: true });
  expect((await fit(t, file, "TV", tv(["hevc", "eac3"]))).map(pathOf)).toBeOk(
    "/media/tt0000001/movie/file?s=abc&audio=1&access_token=tok",
  );
  expect((await fit(t, file, "TV", tv(["hevc", "aac"]))).map(pathOf)).toBeOk(
    "/media/tt0000001/movie/hls/master.m3u8?s=abc&audio=1&aac=&access_token=tok&notext=",
  );
  expect(await fit(t, file, "TV", tv(["h264", "eac3"]))).toBeErr();
  const dolby = { ...file, video: { ...stream(0, "hevc", "video"), hdr: "dv" as const } };
  expect((await fit(t, dolby, "TV", tv(["hevc", "eac3"]))).map(pathOf)).toBeOk(
    "/media/tt0000001/movie/hls/master.m3u8?s=abc&audio=1&access_token=tok&notext=",
  );
  expect((await fit(t, dolby, "TV", tv(["hevc", "dv", "eac3"]))).map(pathOf)).toBeOk(
    "/media/tt0000001/movie/file?s=abc&audio=1&access_token=tok",
  );
});

test("redacted keeps the TV's media token out of the session everyone else sees", () => {
  const view = { device: "tv", state: "playing" as const, time: 0, at: "2024-01-01T00:00:00.000Z" };
  expect(redacted({ ...view, path }).path).toBe("/media/tt0000001/movie/hls/master.m3u8?s=abc&audio=1&aac=");
  expect(redacted({ ...view, path: "/media/tt0000001/movie/file?access_token=tok" }).path).toBe(
    "/media/tt0000001/movie/file",
  );
  expect(redacted({ ...view, path: "/media/tt0000001/movie/file" }).path).toBe("/media/tt0000001/movie/file");
  expect(redacted({ ...view, path: "" }).path).toBe("");
});
