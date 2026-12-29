import type { ApiError as WireError } from "@skoop/contract";
import { PAGE_MAX } from "@skoop/contract/ids";
import { attemptAsync, err, fail, type Failure, okAsync, parseJson, type R, type RA } from "@skoop/std/result";
import { authFetch } from "@/auth/session";
import { m as msg } from "@/paraglide/messages";

// Refusals the daemon names by code are worded here; anything else keeps the daemon's English.
const REFUSALS: Record<string, (p: Record<string, string | number>) => string> = {
  profile_from_config: () => msg.err_profile_from_config(),
  profile_from_config_named: (p) => msg.err_profile_from_config_named({ name: p.name ?? "" }),
  profile_is_builtin: (p) => msg.err_profile_is_builtin({ name: p.name ?? "" }),
  profile_unresolved: (p) => msg.err_profile_unresolved({ name: p.name ?? "" }),
  client_from_config: () => msg.err_client_from_config(),
  playback_from_config: () => msg.err_playback_from_config(),
  roots_nested: () => msg.err_roots_nested(),
  root_not_writable: (p) => msg.err_root_not_writable({ dir: p.dir ?? "" }),
  last_owner: () => msg.err_last_owner(),
  role_from_groups: () => msg.err_role_from_groups(),
  active_from_groups: () => msg.err_active_from_groups(),
  active_from_provider: () => msg.err_active_from_provider(),
  role_above_groups: () => msg.err_role_above_groups(),
  trackers_from_config: () => msg.err_trackers_from_config(),
  indexer_from_config: (p) => msg.err_indexer_from_config({ name: p.name ?? "" }),
  download_not_downloading: (p) => msg.err_download_not_downloading({ id: p.id ?? "", state: p.state ?? "" }),
};
const worded = (e: Failure): Failure => {
  const word = e.code === undefined ? undefined : REFUSALS[e.code];
  return word ? { ...e, message: word(e.params ?? {}) } : e;
};

type Init = Omit<RequestInit, "headers"> & { headers?: Record<string, string> };

export const call = <T>(path: string, init?: Init): RA<T> =>
  attemptAsync(
    "network",
    authFetch(path, { ...init, headers: { "content-type": "application/json", ...init?.headers } }),
  )
    .andThen((res) => attemptAsync("network", res.text()).map((text) => ({ res, text })))
    .andThen(({ res, text }): R<T> => {
      if (res.ok) return parseJson<T>(text, "http");
      const said = parseJson<{ error?: WireError["error"] } | null>(text)
        .map((b) => b?.error)
        .unwrapOr(undefined);
      return err(said ? worded(said) : fail("http", `${res.status} ${res.statusText}`));
    })
    .orTee((f) => console.debug("[api]", init?.method ?? "GET", path, f));

// Every row of a list operation, asking for the next page until `total` is reached.
export const everyRow = <T>(path: string): RA<T[]> => {
  const from = (got: T[]): RA<T[]> =>
    call<{ rows: T[]; total: number }>(
      `${path}${path.includes("?") ? "&" : "?"}limit=${PAGE_MAX}&offset=${got.length}`,
    ).andThen((page) => {
      const all = [...got, ...page.rows];
      return page.rows.length > 0 && all.length < page.total ? from(all) : okAsync(all);
    });
  return from([]);
};

export const json = (body: unknown, method = "POST"): Init => ({ method, body: JSON.stringify(body) });

// A W3C traceparent for one playback attempt, so its requests and the events
// it reports are one trace in the daemon's telemetry. Flagged sampled: the
// daemon follows the caller's choice.
const hex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
export const traceparent = () => `00-${hex(16)}-${hex(8)}-01`;
