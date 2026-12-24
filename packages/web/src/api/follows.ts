import type { Follow, FollowRequest } from "@skoop/contract";
import type { Failure } from "@skoop/std/result";
import { call, json } from "@/api/http";

export const follows = {
  add: (r: FollowRequest) => call<Follow>("/api/follows", json(r)),
  set: (id: number, state: Follow["state"]) => call<Follow>(`/api/follows/${id}`, json({ state }, "PATCH")),
  remove: (id: number, o: { keepalive?: boolean } = {}) =>
    call<{ deleted: boolean }>(`/api/follows/${id}`, { method: "DELETE", ...o }),
};

// An unfollow waits on its toast, because the daemon cannot bring a follow back
// as it was: Undo keeps it, the toast closing sends the DELETE, and so does
// the page going away (keepalive). A send that never lands leaves the follow.
type Waiting = "waiting" | "kept" | "sent";
export const settle = (
  state: Waiting,
  e: "undo" | "closed" | "leaving",
): { state: Waiting; send?: "now" | "keepalive" } =>
  state !== "waiting"
    ? { state }
    : e === "undo"
      ? { state: "kept" }
      : { state: "sent", send: e === "closed" ? "now" : "keepalive" };

export const unfollowLater = (id: number, failed: (f: Failure) => void) => {
  const at: { state: Waiting } = { state: "waiting" };
  const step = (e: "undo" | "closed" | "leaving") => {
    const next = settle(at.state, e);
    at.state = next.state;
    if (next.state !== "waiting") removeEventListener("pagehide", leaving);
    if (next.send) void follows.remove(id, { keepalive: next.send === "keepalive" }).orTee(failed);
  };
  const leaving = () => step("leaving");
  addEventListener("pagehide", leaving);
  return { undo: () => step("undo"), closed: () => step("closed") };
};
