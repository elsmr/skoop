import type { LibraryRow, SettingsView, Snapshot, WatchState } from "@skoop/contract";
import { App } from "@/App";
import { type Answers, recorded } from "../fixtures";

// The whole app on one URL (`parameters.path`), against a daemon that says
// what a story's `answers` say and otherwise what was recorded. Links work.
export const Screen = () => <App />;

// What axe finds on whole screens shows in the Accessibility panel, and stops no build.
export const REVIEW = { layout: "fullscreen", a11y: { test: "todo" } };

export const at = (path: string, answers: Answers = {}, more: Record<string, unknown> = {}) => ({
  parameters: { path, answers, ...more },
});

/* oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- api.json is what the daemon sent */
export const LIBRARY = "/api/library?limit=500&offset=0";
export const rows = () => (recorded(LIBRARY) as { rows: LibraryRow[] }).rows;
export const watching = () => recorded("/api/watch") as WatchState;
export const status = () => recorded("/api/status") as Snapshot;
const settings = () => (recorded("/api/settings") as SettingsView).settings;
/* oxlint-enable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion */

export const listing = (list: LibraryRow[]) => ({ rows: list, total: list.length });

// Every setting at its default and free to change, but for `values`. The dev
// stack's own config file would lock most of them.
export const settingsWith = (values: Record<string, unknown> = {}): SettingsView => ({
  settings: settings().map((s) => {
    const free = { ...s, source: "default" as const, locked: false, where: undefined };
    return s.key in values
      ? { ...free, source: "web" as const, set: true, value: s.secret ? undefined : values[s.key] }
      : { ...free, set: s.default !== undefined, value: s.default };
  }),
});

export const FOLDERS = {
  movies: { paths: ["/srv/media/Movies"], source: "web" },
  series: { paths: ["/srv/media/Series"], source: "web" },
};
// A server its owner has set up in the app.
export const OWN: Answers = {
  "/api/settings": settingsWith({
    "metadata.tmdb.api_key": "set",
    "enrich.subtitles.subdl.api_key": "set",
  }),
  "/api/settings/library": FOLDERS,
};
