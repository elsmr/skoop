import type { AppGrantView, DeviceSessionView, Me, ProviderLink, Role, UserPrefs, UserView } from "@skoop/contract";
import { attemptAsync, err, fail, ok, parseJson, type R, type RA } from "@skoop/std/result";
import { call, json } from "@/api/http";
import { login } from "@/auth/session";

// Linking rides on the login session, like approving a TV, so a 401 goes through
// /login and comes back. Its refusals are `{ error, code }`, worded by the page.
type Said = { url?: string; error?: string; code?: string };
const provider = (path: "link" | "unlink", password: string | undefined): RA<{ url?: string }> =>
  attemptAsync(
    "network",
    fetch(`/oauth/oidc/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    }),
  )
    .andThen((res) => attemptAsync("network", res.status === 401 ? login() : res.text()).map((text) => ({ res, text })))
    .andThen(({ res, text }): R<{ url?: string }> => {
      const said: Said = parseJson<Said>(text || "{}").unwrapOr({});
      return res.ok ? ok({ url: said.url }) : err({ ...fail("oidc", said.error ?? res.statusText), code: said.code });
    });

// Owner only (users:*).
export const users = {
  list: () => call<UserView[]>("/api/users"),
  create: (u: { name: string; role: Role; password: string }) => call<UserView>("/api/users", json(u)),
  update: (id: number, patch: { name?: string; role?: Role; password?: string; active?: boolean }) =>
    call<UserView>(`/api/users/${id}`, json(patch, "PATCH")),
  remove: (id: number) => call<{ deleted: boolean }>(`/api/users/${id}`, { method: "DELETE" }),
};

// The signed-in user's choices the daemon acts on, unlike the browser-local Prefs.
export const me = {
  get: () => call<Me>("/api/me"),
  provider: () => call<ProviderLink>("/api/me/provider"),
  link: (password?: string) => provider("link", password),
  unlink: (password?: string) => provider("unlink", password),
  prefs: () => call<UserPrefs>("/api/me/prefs"),
  setPrefs: (patch: Partial<UserPrefs>) => call<UserPrefs>("/api/me/prefs", json(patch, "PATCH")),
  devices: () => call<DeviceSessionView[]>("/api/me/devices"),
  revokeDevice: (family: string) =>
    call<unknown>(`/api/me/devices/${encodeURIComponent(family)}`, { method: "DELETE" }),
  apps: () => call<AppGrantView[]>("/api/me/apps"),
  revokeApp: (client: string) => call<unknown>(`/api/me/apps?${new URLSearchParams({ client })}`, { method: "DELETE" }),
};
