import type {
  Check,
  ClientsView,
  DirsView,
  HealthReport,
  IndexerImported,
  IndexerSpec,
  IndexerView,
  LibraryView,
  OrganizeProposal,
  OrganizeRequest,
  OrganizeResult,
  PlaybackView,
  QualityOverlay,
  QualityView,
  SettingsPatch,
  SettingsView,
  TrackersView,
} from "@skoop/contract";
import { call, json } from "@/api/http";
import { m as msg } from "@/paraglide/messages";

// Owner only (settings:*); `can()` in auth says whether to show them.
export const indexers = {
  list: () => call<IndexerView[]>("/api/indexers"),
  save: (name: string, spec: IndexerSpec, enabled = true) =>
    call<IndexerView>("/api/indexers", json({ name, spec, enabled })),
  export: () => call<{ lines: string[] }>("/api/indexers/export"),
  import: (lines: string[]) => call<IndexerImported[]>("/api/indexers/import", json({ lines })),
  update: (name: string, patch: { enabled?: boolean; spec?: IndexerSpec }) =>
    call<IndexerView>(`/api/indexers/${encodeURIComponent(name)}`, json(patch, "PATCH")),
  remove: (name: string) =>
    call<{ deleted: boolean }>(`/api/indexers/${encodeURIComponent(name)}`, { method: "DELETE" }),
  test: (name: string, spec?: IndexerSpec) => call<Check>("/api/indexers/test", json({ name, spec })),
};

export const trackers = {
  get: () => call<TrackersView>("/api/settings/trackers"),
  set: (list: string[]) => call<TrackersView>("/api/settings/trackers", json({ trackers: list }, "PUT")),
};

export const clients = {
  get: () => call<ClientsView>("/api/settings/clients"),
  set: (external: NonNullable<ClientsView["external"]>) =>
    call<ClientsView>("/api/settings/clients", json(external, "PUT")),
  clear: () => call<ClientsView>("/api/settings/clients", { method: "DELETE" }),
};

export const playback = {
  // Read by anyone signed in.
  get: () => call<PlaybackView>("/api/settings/playback"),
  set: (streamWhileDownloading: boolean) =>
    call<PlaybackView>("/api/settings/playback", json({ stream_while_downloading: streamWhileDownloading }, "PUT")),
};

export const quality = {
  get: () => call<QualityView>("/api/settings/quality"),
  set: (overlay: QualityOverlay) => call<QualityView>("/api/settings/quality", json(overlay, "PUT")),
};

export const roots = {
  get: () => call<LibraryView>("/api/settings/library"),
  set: (patch: Partial<Record<"movies" | "series", string[]>>) =>
    call<LibraryView>("/api/settings/library", json(patch, "PUT")),
  dirs: (path: string) => call<DirsView>(`/api/settings/library/dirs?path=${encodeURIComponent(path)}`),
};

export const organize = {
  plan: () => call<OrganizeProposal[]>("/api/library/organize"),
  // 409: another apply is running, from this or another client.
  apply: (entries: OrganizeRequest["entries"]) =>
    call<OrganizeResult>("/api/library/organize", json({ entries })).mapErr((f) =>
      f.scope === "busy" ? { ...f, message: msg.organize_busy() } : f,
    ),
};

export const settings = {
  get: () => call<SettingsView>("/api/settings"),
  // `unchecked`: also when a new sign-in provider does not answer.
  set: (patch: SettingsPatch, unchecked = false) =>
    call<SettingsView>(`/api/settings${unchecked ? "?unchecked=true" : ""}`, json(patch, "PATCH")),
};

// Tries a saved key; undefined when there is none of that name.
export const checkService = (name: string) =>
  call<HealthReport>(`/api/health?only=${encodeURIComponent(name)}`).map(({ checks }) => checks[0]);

export const health = (remote: boolean) => call<HealthReport>(`/api/health${remote ? "?remote" : ""}`);
