import type { AppGrantView, DeviceSessionView, Me, Role, UserPrefs, UserView } from "@skoop/contract";
import { call, json } from "@/api/http";

// Owner only (users:*).
export const users = {
  list: () => call<UserView[]>("/api/users"),
  create: (u: { name: string; role: Role; password: string }) => call<UserView>("/api/users", json(u)),
  update: (id: number, patch: { name?: string; role?: Role; password?: string }) =>
    call<UserView>(`/api/users/${id}`, json(patch, "PATCH")),
  remove: (id: number) => call<{ deleted: boolean }>(`/api/users/${id}`, { method: "DELETE" }),
};

// The signed-in user's choices the daemon acts on, unlike the browser-local Prefs.
export const me = {
  get: () => call<Me>("/api/me"),
  prefs: () => call<UserPrefs>("/api/me/prefs"),
  setPrefs: (patch: Partial<UserPrefs>) => call<UserPrefs>("/api/me/prefs", json(patch, "PATCH")),
  devices: () => call<DeviceSessionView[]>("/api/me/devices"),
  revokeDevice: (family: string) =>
    call<unknown>(`/api/me/devices/${encodeURIComponent(family)}`, { method: "DELETE" }),
  apps: () => call<AppGrantView[]>("/api/me/apps"),
  revokeApp: (client: string) => call<unknown>(`/api/me/apps?${new URLSearchParams({ client })}`, { method: "DELETE" }),
};
