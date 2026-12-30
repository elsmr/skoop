import type { LibraryRow, Snapshot, UserPrefs, WatchState } from "@skoop/contract";
import { parseJson } from "@skoop/std/result";
import { NONE_HIDDEN, useHidden } from "@/activity/dismissed";
import { call, everyRow } from "@/api/http";
import { useLive } from "@/api/status";
import { useWatch } from "@/api/watch";
import { session } from "@/auth/session";
import { merge, type Title } from "@/library/model";
import { useMe, usePrefs } from "@/prefs";
import api from "./api.json";
import { written } from "./writes";

// The daemon, as far as the stories need one: what capture.ts recorded from
// the seeded dev library, moved forward by the time since, so "aired two days
// ago" and "airs in five days" stay true. Writes succeed (writes.ts);
// anything not recorded is a 404, as it would be from the daemon.
const routes: Record<string, unknown> = api.routes;
const DAY = 86_400_000;
const since = Date.now() - Date.parse(api.capturedAt);
const STAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const moved = (v: unknown): unknown =>
  typeof v === "string" && STAMP.test(v)
    ? new Date(Date.parse(v) + since).toISOString()
    : typeof v === "string" && DATE.test(v)
      ? new Date(Date.parse(v) + Math.round(since / DAY) * DAY).toISOString().slice(0, 10)
      : Array.isArray(v)
        ? v.map(moved)
        : typeof v === "object" && v !== null
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, moved(x)]))
          : v;

// What a story has the daemon say instead, by path or "METHOD path": a body, or
// a function that answers for itself (`refused`, `never`).
export type Answers = Record<string, unknown>;
type Asked = { answers: Answers; scope?: string; fetch: typeof fetch };
declare global {
  interface Window {
    storyDaemon?: Asked;
  }
}
// On the window, as an edit can have two copies of this module loaded at once.
const asked = (window.storyDaemon ??= { answers: {}, fetch: globalThis.fetch.bind(globalThis) });
export const refused =
  (status: number, message: string, body: unknown = { error: { scope: "story", message } }) =>
  () =>
    reply(status, body);
export const never = () => new Promise<Response>(() => {});
// What was recorded for a path, to change one thing of; its times move when it is sent.
export const recorded = (path: string): unknown => routes[path];

const DIRS = { exists: true, dirs: ["Movies", "Series", "Downloads"] };
const SCOPE =
  "openid profile library:read media:read account watch downloads:write follows:write library:write users:read users:write settings:read settings:write";
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const answerTo = (paths: string[]) => paths.find((k) => k in asked.answers || k in routes);
const get = (path: string): unknown => {
  const key = answerTo([path]);
  return key === undefined ? undefined : (asked.answers[key] ?? routes[key]);
};
const stub = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  const path = url.pathname + url.search;
  const method = init?.method ?? "GET";
  // Typing a path asks for the folders in it.
  if (url.pathname === "/api/settings/library/dirs") return reply(200, DIRS);
  const said = [`${method} ${path}`, `${method} ${url.pathname}`, ...(method === "GET" ? [path, url.pathname] : [])];
  const key = said.find((k) => k in asked.answers);
  if (key !== undefined) {
    const answer = asked.answers[key];
    return typeof answer === "function" ? answer() : reply(200, moved(answer));
  }
  if (url.pathname === "/oauth/token")
    return reply(200, { expires_in: 3600, scope: asked.scope ?? SCOPE, access_token: "story" });
  if (!url.pathname.startsWith("/api/") && !url.pathname.startsWith("/media/")) return asked.fetch(input, init);
  if (method !== "GET") {
    const sent = parseJson(typeof init?.body === "string" ? init.body : "null");
    const { reply: answer, keep } = written({ method, path: url.pathname, sent: sent.unwrapOr(null), get });
    if (keep) asked.answers = { ...asked.answers, [keep.path]: keep.value };
    return reply(200, moved(answer));
  }
  const known = [path, url.pathname].find((k) => k in routes);
  return known !== undefined
    ? reply(200, moved(routes[known]))
    : reply(404, { error: { code: "not_found", message: `No fixture for ${path}` } });
};
globalThis.fetch = Object.assign(stub, { preconnect: globalThis.fetch.preconnect });

// The daemon's push channel: open, and silent.
Object.assign(globalThis, {
  EventSource: class extends EventTarget {
    constructor() {
      super();
      setTimeout(() => this.dispatchEvent(new Event("open")));
    }
    close() {}
  },
});

// The stores App fills on start, as they are right after sign-in as `dev`.
const stores = async () => {
  const [snapshot, library, watch, me] = await Promise.all([
    call<Snapshot>("/api/status").unwrapOr(undefined),
    everyRow<LibraryRow>("/api/library").unwrapOr(undefined),
    call<WatchState>("/api/watch").unwrapOr(undefined),
    call<UserPrefs>("/api/me/prefs").unwrapOr(undefined),
  ]);
  return { snapshot, library, watch, me };
};
const start = await stores();
export const fixture = { ...start, titles: merge(start.library, start.snapshot, NONE_HIDDEN) };

const LEFT = [
  "skoop.setup.steps",
  "skoop.prefs",
  "skoop.dismissed",
  "skoop.dismissedRuns",
  "skoop.clearedAt",
  "skoop.failuresSeen",
];

// Every story starts from the same daemon state, but for its own `answers`; a
// story that changes a store changes it after this.
export const seed = async ({ parameters }: { parameters: { answers?: Answers; scope?: string } }) => {
  asked.answers = parameters.answers ?? {};
  asked.scope = parameters.scope;
  // Setup is behind this browser, or Home would lead to it.
  localStorage.setItem("skoop.setup", "done");
  // What a story before this one left in the browser. Not all of it: Storybook keeps its own there.
  for (const key of LEFT) localStorage.removeItem(key);
  useHidden.setState(NONE_HIDDEN, true);
  // The toolbar has the theme.
  usePrefs.setState({ theme: usePrefs.getState().theme, spotlight: true, shelves: [] }, true);
  await session();
  const { snapshot, library, watch, me } = parameters.answers ? await stores() : start;
  useLive.setState({ snapshot, library, connected: true, error: undefined }, true);
  useWatch.setState({ watch }, true);
  useMe.setState({ me }, true);
};

const EMPTY: Title = {
  imdbId: "tt0000000",
  kind: "movie",
  title: "",
  onDisk: false,
  pending: true,
  downloads: [],
  follows: [],
  indexing: [],
};
// A seeded title by name (AGENTS.md lists them and the state each is in).
export const title = (name: string): Title => fixture.titles.find((t) => t.title === name) ?? EMPTY;
