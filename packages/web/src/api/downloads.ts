import type { AddRequest, AddResult, Download, DownloadDetail } from "@skoop/contract";
import { call, json } from "@/api/http";

export const downloads = {
  add: (r: AddRequest) => call<AddResult>("/api/downloads", json(r)),
  get: (id: number) => call<DownloadDetail>(`/api/downloads/${id}`),
  abandon: (id: number, keepFiles: boolean) =>
    call<Download>(`/api/downloads/${id}${keepFiles ? "?keepFiles" : ""}`, { method: "DELETE" }),
  pause: (id: number, paused: boolean) => call<Download>(`/api/downloads/${id}`, json({ paused }, "PATCH")),
  enrich: (id: number) => call<unknown>(`/api/downloads/${id}/enrich`, { method: "POST" }),
};
