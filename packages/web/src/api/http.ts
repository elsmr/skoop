import type { ApiError as WireError } from "@skoop/contract";
import { parseJson } from "@skoop/contract/json";
import { authFetch } from "@/auth";
import { debug } from "@/debug";
import { m as msg } from "@/paraglide/messages";

export type ApiError = WireError["error"];
export type Res<T> = { ok: true; data: T } | { ok: false; error: ApiError };

// Refusals the daemon names by code are worded here; anything else keeps the daemon's English.
const REFUSALS: Record<string, (p: Record<string, string | number>) => string> = {
  profile_from_config: () => msg.err_profile_from_config(),
  profile_from_config_named: (p) => msg.err_profile_from_config_named({ name: p.name ?? "" }),
  profile_is_builtin: (p) => msg.err_profile_is_builtin({ name: p.name ?? "" }),
  profile_unresolved: (p) => msg.err_profile_unresolved({ name: p.name ?? "" }),
  client_from_config: () => msg.err_client_from_config(),
  roots_nested: () => msg.err_roots_nested(),
  root_not_writable: (p) => msg.err_root_not_writable({ dir: p.dir ?? "" }),
  last_owner: () => msg.err_last_owner(),
  trackers_from_config: () => msg.err_trackers_from_config(),
  indexer_from_config: (p) => msg.err_indexer_from_config({ name: p.name ?? "" }),
  download_not_downloading: (p) => msg.err_download_not_downloading({ id: p.id ?? "", state: p.state ?? "" }),
};
const worded = (e: ApiError): ApiError => {
  const word = e.code === undefined ? undefined : REFUSALS[e.code];
  return word ? { ...e, message: word(e.params ?? {}) } : e;
};

export const call = async <T>(path: string, init?: RequestInit): Promise<Res<T>> => {
  try {
    const res = await authFetch(path, { ...init, headers: { "content-type": "application/json", ...init?.headers } });
    const text = await res.text();
    if (res.ok) {
      const body = parseJson<T>(text);
      return body.ok ? body : { ok: false, error: { scope: "http", message: body.error } };
    }
    const body = parseJson<{ error?: ApiError }>(text);
    const error =
      body.ok && body.data?.error
        ? worded(body.data.error)
        : { scope: "http", message: `${res.status} ${res.statusText}` };
    debug("[api]", init?.method ?? "GET", path, res.status, error);
    return { ok: false, error };
  } catch (e) {
    debug("[api]", init?.method ?? "GET", path, e);
    return { ok: false, error: { scope: "network", message: e instanceof Error ? e.message : String(e) } };
  }
};

export const json = (body: unknown, method = "POST"): RequestInit => ({ method, body: JSON.stringify(body) });

// A W3C traceparent for one playback attempt, so its requests and the events
// it reports are one trace in the daemon's telemetry. Flagged sampled: the
// daemon follows the caller's choice.
const hex = (bytes: number) =>
  Array.from(crypto.getRandomValues(new Uint8Array(bytes)), (b) => b.toString(16).padStart(2, "0")).join("");
export const traceparent = () => `00-${hex(16)}-${hex(8)}-01`;
