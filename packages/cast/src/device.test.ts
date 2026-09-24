import { expect, test } from "bun:test";
import type { Channel, Inbound } from "./channel";
import { launch, session } from "./device";
import { okAsync } from "@skoop/std/result";

const app = { appId: "41EBC311", sessionId: "s", transportId: "web-1" };
const media = "urn:x-cast:com.google.cast.media";

const fake = (reply: (body: Record<string, unknown>) => Record<string, unknown>) => {
  const listeners = new Set<(m: Inbound) => void>();
  const sent: Record<string, unknown>[] = [];
  const ch: Channel = {
    localAddress: "192.168.1.7",
    send: () => {},
    request: (_d, _ns, body) => {
      sent.push(body);
      return okAsync(reply(body));
    },
    onMessage: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    onClose: () => {},
    close: () => {},
  };
  const push = (data: Record<string, unknown>) => {
    const m = { message: { source: app.transportId, destination: "x", namespace: media, payload: "" }, data };
    for (const fn of listeners) fn(m);
  };
  return { ch, sent, push };
};

const status = (playerState: string, idleReason?: string) => ({
  type: "MEDIA_STATUS",
  requestId: 0,
  status: [{ mediaSessionId: 7, playerState, currentTime: 0, ...(idleReason ? { idleReason } : {}) }],
});

test("a media session that ended is forgotten", async () => {
  const { ch, sent, push } = fake(() => ({ type: "MEDIA_STATUS", status: [] }));
  const s = session(ch, app);
  push(status("IDLE"));
  push(status("BUFFERING"));
  push(status("IDLE", "ERROR"));
  expect(
    (await s.pause()).match(
      () => "",
      (e) => e.message,
    ),
  ).toBe("nothing is loaded");
  expect(sent).toHaveLength(0);
});

test("the receiver's refusals read as what they are", async () => {
  const stale = fake(() => ({ type: "INVALID_REQUEST", reason: "INVALID_MEDIA_SESSION_ID", requestId: 4 }));
  const s = session(stale.ch, app);
  stale.push(status("PLAYING"));
  expect(
    (await s.play()).match(
      () => "",
      (e) => e.message,
    ),
  ).toBe("nothing is loaded");
  const failed = fake(() => ({ type: "LOAD_FAILED", requestId: 2 }));
  const r = await session(failed.ch, app).load({ url: "http://x/m.m3u8", contentType: "application/x-mpegURL" });
  expect(
    r.match(
      () => "",
      (e) => e.message,
    ),
  ).toBe("the device replied LOAD_FAILED");
});

test("launch lets a Google TV start the Android app under the id", async () => {
  const { ch, sent } = fake(() => ({ type: "RECEIVER_STATUS", requestId: 1, status: { applications: [app] } }));
  const s = await launch(ch, app.appId);
  expect(s.isOk() && s.value.app).toEqual(app);
  expect(sent[0]).toEqual({ type: "LAUNCH", appId: app.appId, supportedAppTypes: ["WEB", "ANDROID_TV"] });
  const atv = { appId: "47A5C963", universalAppId: app.appId, sessionId: "s", transportId: "atv-1" };
  const started = await launch(
    fake(() => ({ type: "RECEIVER_STATUS", requestId: 1, status: { applications: [atv] } })).ch,
    app.appId,
  );
  expect(started.isOk() && started.value.app.transportId).toBe("atv-1");
});
