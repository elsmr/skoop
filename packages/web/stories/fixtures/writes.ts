// What a write to the faked daemon does: enough for the page to go on as it
// would, kept until the next story. Everything is by shape, so a body that is
// not what the page sends changes nothing.
type Body = Record<string, unknown>;
const body = (x: unknown): Body => (typeof x === "object" && x !== null && !Array.isArray(x) ? { ...x } : {});
const rows = (x: unknown): Body[] => (Array.isArray(x) ? x.map(body) : []);

type Write = { method: string; path: string; sent: unknown; get: (path: string) => unknown };
// `keep`: what a GET of `path` says from now on.
type Written = { reply: unknown; keep?: { path: string; value: unknown } };

const LIST = /^(\/api\/(?:users|indexers))\/([^/]+)$/;

export const written = ({ method, path, sent, get }: Write): Written => {
  const now = body(sent);
  const all = (reply: unknown): Written => ({ reply, keep: { path, value: reply } });

  if (path === "/api/settings") {
    const settings = rows(body(get(path)).settings).map((s) => {
      const key = String(s.key);
      if (!(key in now)) return s;
      const value = now[key] ?? undefined;
      const set = value !== undefined;
      return { ...s, set, source: set ? "web" : "default", value: s.secret ? undefined : (value ?? s.default) };
    });
    return all({ settings });
  }
  if (path === "/api/settings/library") {
    const roots = Object.entries(now).map(([kind, paths]) => [kind, { paths, source: "web" }]);
    return all({ ...body(get(path)), ...Object.fromEntries(roots) });
  }
  if (path === "/api/settings/quality") {
    const before = rows(body(get(path)).profiles);
    const profiles = Object.entries(body(now.profiles)).map(([id, layer]) => ({
      id,
      builtin: before.some((p) => p.id === id && p.builtin === true),
      rules: layer,
      label: body(layer).label ?? id,
      source: "web",
      layer,
    }));
    const kept = before.filter((p) => p.source !== "web" && !profiles.some((x) => x.id === p.id));
    return all({
      default: now.profile === undefined ? { name: "hd", source: "default" } : { name: now.profile, source: "web" },
      profiles: [...kept, ...profiles],
      over: [],
    });
  }
  if (path === "/api/settings/playback")
    return all({ streamWhileDownloading: now.stream_while_downloading === true, source: "web" });
  if (path === "/api/settings/clients")
    return all(method === "DELETE" ? { source: "builtin" } : { source: "web", external: now });
  if (path === "/api/settings/trackers" || path === "/api/me/prefs")
    return all({ ...body(get(path)), ...now, ...(path.endsWith("trackers") && { source: "web" }) });

  if (path === "/api/library/organize") {
    const wanted = rows(now.entries);
    const applied = rows(get(path)).flatMap((p) => {
      const entry = body(p.entry);
      if (!wanted.some((w) => w.path === entry.path)) return [];
      return [{ path: entry.path, item: p.item ?? rows(p.candidates)[0], moves: p.moves, swept: true }];
    });
    return { reply: { applied, failed: [], skipped: [] } };
  }
  if (path === "/api/downloads") return { reply: { downloads: [], skipped: [], notes: [] } };
  if (path === "/api/indexers/test") return { reply: { name: now.name, ok: true, detail: "16 results" } };
  if (path === "/api/indexers/import") {
    const added = (Array.isArray(now.lines) ? now.lines : []).map((line) => {
      const url = String(line);
      const key = /[?&]apikey=([^&#]*)/.exec(url)?.[1];
      const refused = (code: string) => ({
        check: { name: "indexer", ok: false, code, params: { host: url.split("/")[2], said: "Invalid API key" } },
      });
      if (/\/torznab(\/|$)|\/\d+\/api$/.test(url) && key === undefined) return refused("indexer_needs_key");
      if (key === "wrong") return refused("indexer_said");
      const site = URL.canParse(url) ? new URL(url).hostname.split(".").at(-2) : undefined;
      const name = /\/indexers\/([^/]+)/.exec(url)?.[1] ?? site ?? "indexer";
      const check = { name, ok: true, detail: "16 results" };
      return {
        check,
        indexer: { name, spec: { kind: "torznab", url, api_key: "" }, source: "web", enabled: true, check },
      };
    });
    return {
      reply: added,
      keep: {
        path: "/api/indexers",
        value: [...rows(get("/api/indexers")), ...added.flatMap((a) => ("indexer" in a ? [a.indexer] : []))],
      },
    };
  }
  if (path === "/api/indexers" || path === "/api/users") {
    const { password: _, ...given } = now;
    const row =
      path === "/api/users"
        ? { ...given, id: Date.now(), createdAt: new Date().toISOString(), active: true }
        : { source: "web", ...given, check: { name: now.name, ok: true, detail: "16 results" } };
    return { reply: row, keep: { path, value: [...rows(get(path)), row] } };
  }
  const [, list, id] = LIST.exec(path) ?? [];
  if (list !== undefined && id !== undefined) {
    const { password: _, ...given } = now;
    const is = (r: Body) => String(r.id ?? r.name) === decodeURIComponent(id);
    const before = rows(get(list));
    if (method === "DELETE")
      return { reply: { deleted: true }, keep: { path: list, value: before.filter((r) => !is(r)) } };
    const after = before.map((r) => (is(r) ? { ...r, ...given } : r));
    return { reply: after.find(is), keep: { path: list, value: after } };
  }
  return { reply: {} };
};
