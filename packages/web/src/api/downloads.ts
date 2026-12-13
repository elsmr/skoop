import type { AddRequest, AddResult, Download, DownloadDetail, SwapRequest } from "@skoop/contract";
import { call, json } from "@/api/http";

export const downloads = {
  add: (r: AddRequest) => call<AddResult>("/api/downloads", json(r)),
  get: (id: number) => call<DownloadDetail>(`/api/downloads/${id}`),
  abandon: (id: number, keepFiles: boolean) =>
    call<Download>(`/api/downloads/${id}${keepFiles ? "?keepFiles" : ""}`, { method: "DELETE" }),
  // Without a release the daemon takes the best other one.
  swap: (id: number, r: SwapRequest) => call<Download>(`/api/downloads/${id}/swap`, json(r)),
  pause: (id: number, paused: boolean) => call<Download>(`/api/downloads/${id}`, json({ paused }, "PATCH")),
  reannounce: (id: number) => call<unknown>(`/api/downloads/${id}/reannounce`, { method: "POST" }),
  addPeer: (id: number, addr: string) => call<{ added: boolean }>(`/api/downloads/${id}/peers`, json({ addr })),
  enrich: (id: number) => call<unknown>(`/api/downloads/${id}/enrich`, { method: "POST" }),
};
