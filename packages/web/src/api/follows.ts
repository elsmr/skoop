import type { Follow, FollowRequest } from "@skoop/contract";
import { call, json } from "@/api/http";

export const follows = {
  add: (r: FollowRequest) => call<Follow>("/api/follows", json(r)),
  set: (id: number, state: Follow["state"]) => call<Follow>(`/api/follows/${id}`, json({ state }, "PATCH")),
  remove: (id: number) => call<{ deleted: boolean }>(`/api/follows/${id}`, { method: "DELETE" }),
};
