import { expect, test } from "bun:test";
import type { ServerWebSocket } from "bun";
import "@skoop/core/test";
import type { MediaStatus } from "@skoop/cast";
import { player, type Via } from "./player";

const app = { appId: "skoop-tv", sessionId: "tv-1", transportId: "tv-1", displayName: "Living room" };

const fake = () => {
  const sent: Record<string, unknown>[] = [];
  const closed: (number | undefined)[] = [];
  const ws: Pick<ServerWebSocket<Via>, "send" | "close"> = {
    send: (raw) => {
      const body: Record<string, unknown> = JSON.parse(String(raw));
      return sent.push(body);
    },
    close: (code) => {
      closed.push(code);
    },
  };
  return { ws, sent, closed };
};
const status = (playerState: MediaStatus["playerState"], requestId = 0, extra: Record<string, unknown> = {}) => ({
  type: "MEDIA_STATUS",
  requestId,
  status: [{ mediaSessionId: 1, playerState, currentTime: 3, ...extra }],
});

test("commands carry a requestId and resolve with the status that echoes it", async () => {
  const { ws, sent } = fake();
  const p = player(ws, app);
  const seen: MediaStatus[] = [];
  p.onStatus((s) => seen.push(s));
  const load = p.load({ url: "http://tv/media/tt1/movie/file?x", contentType: "video/mp4", start: 3 });
  expect(sent[0]).toMatchObject({
    type: "LOAD",
    requestId: 1,
    currentTime: 3,
    media: { contentId: "http://tv/media/tt1/movie/file?x" },
  });
  p.receive(status("BUFFERING", 1));
  expect((await load).map((s) => s.playerState)).toBeOk("BUFFERING");
  p.receive(status("PLAYING"));
  const pause = p.pause();
  expect(sent[1]).toMatchObject({ type: "PAUSE", requestId: 2, mediaSessionId: 1 });
  p.receive(status("PAUSED", 2));
  expect((await pause).map((s) => s.playerState)).toBeOk("PAUSED");
  expect(seen.map((s) => s.playerState)).toEqual(["BUFFERING", "PLAYING", "PAUSED"]);
  p.receive(status("IDLE", 0, { idleReason: "FINISHED" }));
  expect(await p.play()).toBeErr();
  expect(sent).toHaveLength(2);
});

test("the app's own messages reach onMessage; the end rejects what is in flight", async () => {
  const { ws, sent, closed } = fake();
  const p = player(ws, app);
  const own: Record<string, unknown>[] = [];
  p.onMessage("urn:x-cast:skoop", (d) => own.push(d));
  const ended: string[] = [];
  p.onEnd((r) => ended.push(r));
  p.receive({ type: "caps", codecs: ["hevc"], hdr: true });
  p.receive({ type: "error", code: 104 });
  p.send("urn:x-cast:skoop", { type: "subtitles", offset: 1 });
  expect(own.map((d) => d.type)).toEqual(["caps", "error"]);
  expect(sent).toEqual([{ type: "subtitles", offset: 1 }]);
  const pending = p.status();
  p.end("socket closed");
  expect(await pending).toBeErr();
  expect(ended).toEqual(["socket closed"]);
  expect(await p.quit()).toBeOk(undefined);
  expect(closed).toEqual([1001]);
});
