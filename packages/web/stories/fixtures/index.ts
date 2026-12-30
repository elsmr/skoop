import type { LibraryRow, Snapshot, UserPrefs, WatchState } from "@skoop/contract";
import { NONE_HIDDEN } from "@/activity/dismissed";
import { call, everyRow } from "@/api/http";
import { useLive } from "@/api/status";
import { useWatch } from "@/api/watch";
import { session } from "@/auth/session";
import { merge, type Title } from "@/library/model";
import { useMe, usePrefs } from "@/prefs";
import api from "./api.json";

// The daemon, as far as the stories need one: what capture.ts recorded from
// the seeded dev library, moved forward by the time since, so "aired two days
// ago" and "airs in five days" stay true. Writes succeed and change nothing;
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
const asked: { answers: Answers; scope?: string } = { answers: {} };
export const refused =
  (status: number, message: string, body: unknown = { error: { scope: "story", message } }) =>
  () =>
    reply(status, body);
export const never = () => new Promise<Response>(() => {});
// What was recorded for a path, to change one thing of.
export const recorded = (path: string): unknown => moved(routes[path]);

const DIRS = { exists: true, dirs: ["Movies", "Series", "Downloads"] };
const SCOPE =
  "openid profile library:read media:read account watch downloads:write follows:write library:write users:read users:write settings:read settings:write";
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const real = globalThis.fetch.bind(globalThis);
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
  if (!url.pathname.startsWith("/api/") && !url.pathname.startsWith("/media/")) return real(input, init);
  if (method !== "GET") return reply(200, {});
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

// Every story starts from the same daemon state, but for its own `answers`; a
// story that changes a store changes it after this.
export const seed = async ({ parameters }: { parameters: { answers?: Answers; scope?: string } }) => {
  asked.answers = parameters.answers ?? {};
  asked.scope = parameters.scope;
  // Setup is behind this browser, or Home would lead to it.
  localStorage.setItem("skoop.setup", "done");
  localStorage.removeItem("skoop.setup.steps");
  // The toolbar has the theme.
  usePrefs.setState({ ...usePrefs.getInitialState(), theme: usePrefs.getState().theme }, true);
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
