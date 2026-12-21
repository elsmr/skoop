import { expect, test } from "bun:test";
import { settle } from "./follows";

test("an unfollow waiting on its toast is sent once the toast closes or the page goes", () => {
  expect(settle("waiting", "closed")).toEqual({ state: "sent", send: "now" });
  expect(settle("waiting", "leaving")).toEqual({ state: "sent", send: "keepalive" });
});

test("Undo keeps the follow and nothing is sent", () => {
  expect(settle("waiting", "undo")).toEqual({ state: "kept" });
});

test("an unfollow is settled once", () => {
  expect(settle("sent", "leaving")).toEqual({ state: "sent" });
  expect(settle("sent", "undo")).toEqual({ state: "sent" });
  expect(settle("kept", "closed")).toEqual({ state: "kept" });
  expect(settle("kept", "leaving")).toEqual({ state: "kept" });
});
