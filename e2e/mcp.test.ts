import { afterAll, beforeAll, expect, test } from "bun:test";
import { daemon, fakes, home, MOVIE, removeTempDirs, TWINS } from "./harness";

type Tool = { name: string; annotations: { readOnlyHint: boolean } };
type Reply<T> = { status: number; headers: Headers; result?: T; error?: unknown };

const fake = fakes();
const h = await home(fake.url);
const d = await daemon(h);
const OWNER = { name: "owner", password: "correct horse" };
const VIEWER = { name: "viewer", password: "viewer horse" };
const CLIENT = "https://mcp.example/client.json";
const REDIRECT = "http://127.0.0.1:43210/callback";
const sameOrigin = { "content-type": "application/json", "sec-fetch-site": "same-origin" };

beforeAll(async () => {
  expect(d.up).toBe(true);
  await d.claim(OWNER.name, OWNER.password);
  await d.asUser(OWNER.name, OWNER.password, "users:write");
  const viewer = await d.api<{ id?: number }>("/api/users", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...VIEWER, role: "viewer" }),
  });
  expect(viewer.id).toBeNumber();
});
afterAll(async () => {
  await d.stop();
  await fake.stop();
  removeTempDirs();
});

// What an MCP client does once it has found the daemon: the CIMD
// authorization code flow with S256 PKCE, bound to /mcp, approved on the
// consent page by `user`.
const mcpToken = async (user: { name: string; password: string }, scope: string) => {
  const cookie = await d.login(user.name, user.password);
  const verifier = crypto.getRandomValues(new Uint8Array(32)).toBase64({ alphabet: "base64url", omitPadding: true });
  const search = `?${new URLSearchParams({
    response_type: "code",
    client_id: CLIENT,
    redirect_uri: REDIRECT,
    scope,
    state: "s",
    code_challenge: new Bun.CryptoHasher("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    resource: `${d.url}/mcp`,
  })}`;
  const authorize = await fetch(`${d.url}/oauth/authorize${search}`, { redirect: "manual", headers: { cookie } });
  expect([authorize.status, new URL(authorize.headers.get("location") ?? "", d.url).pathname]).toEqual([
    302,
    "/consent",
  ]);
  const consent = await fetch(`${d.url}/oauth/consent`, {
    method: "POST",
    headers: { ...sameOrigin, cookie },
    // Everything asked for stays ticked; the role still narrows it.
    body: JSON.stringify({ request: search, approve: true, scopes: scope.split(" ") }),
  });
  const { redirect }: { redirect: string } = await consent.json();
  const code = new URL(redirect).searchParams.get("code") ?? "";
  const token = await fetch(`${d.url}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: CLIENT,
      code,
      redirect_uri: REDIRECT,
      code_verifier: verifier,
    }),
  });
  const body: { access_token?: string; scope?: string } = await token.json();
  expect(body.access_token).toBeString();
  return body.access_token ?? "";
};

// Streamable HTTP: the reply is JSON or one SSE event carrying it.
const rpc = async <T = unknown>(
  token: string,
  method: string,
  params: Record<string, unknown> = {},
): Promise<Reply<T>> => {
  const notification = method.startsWith("notifications/");
  const res = await fetch(`${d.url}/mcp`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      "mcp-protocol-version": "2025-11-25",
    },
    body: JSON.stringify({ jsonrpc: "2.0", method, params, ...(notification ? {} : { id: 1 }) }),
  });
  const text = await res.text();
  const data = (res.headers.get("content-type") ?? "").startsWith("text/event-stream")
    ? text
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5))
        .join("\n")
    : text;
  const message: { result?: T; error?: unknown } = data.trim() === "" ? {} : JSON.parse(data);
  return { status: res.status, headers: res.headers, ...message };
};
const connect = async (token: string) => {
  const init = await rpc(token, "initialize", {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "e2e", version: "0" },
  });
  expect(init.result).toMatchObject({ serverInfo: { name: "skoop" } });
  expect((await rpc(token, "notifications/initialized")).status).toBeLessThan(300);
  const listed = await rpc<{ tools: Tool[] }>(token, "tools/list");
  return listed.result?.tools ?? [];
};
type Called<T> = { isError?: boolean; structuredContent?: T; content: { text: string }[] };
const call = async <T = unknown>(
  token: string,
  name: string,
  args: Record<string, unknown> = {},
): Promise<Called<T>> => {
  const reply = await rpc<Called<T>>(token, "tools/call", { name, arguments: args });
  expect(reply.result, `${name}: ${JSON.stringify(reply.error)}`).toBeDefined();
  return reply.result ?? { content: [] };
};

const scopes = async (): Promise<string> => {
  const metadata: { scopes_supported: string[] } = await (
    await fetch(`${d.url}/.well-known/oauth-protected-resource/mcp`)
  ).json();
  return metadata.scopes_supported.join(" ");
};

test("the owner's MCP client lists every tool, reads the library through them, and its downloads say they came over MCP", async () => {
  const token = await mcpToken(OWNER, await scopes());
  const tools = await connect(token);
  expect(tools).toHaveLength(18);
  const reads: [string, Record<string, unknown>][] = [
    ["search_titles", { q: "harbor" }],
    ["list_library", {}],
    ["list_downloads", {}],
    ["get_title", { imdb: MOVIE.imdb_id }],
  ];
  for (const [name, args] of reads) {
    const result = await call(token, name, args);
    expect(result.isError, `${name}: ${result.content[0]?.text}`).toBeUndefined();
    expect(result.structuredContent, name).toBeDefined();
  }

  fake.releases.push(fake.stalled("Northern.Lights.2010.1080p.WEB-DL.x264-GRP"));
  const added = await call<{ downloads: { id: number }[] }>(token, "add_download", { imdbId: TWINS[0]?.imdb_id ?? "" });
  expect(added.isError, added.content[0]?.text).toBeUndefined();
  const id = added.structuredContent?.downloads[0]?.id ?? 0;
  const detail = await call<{ events: { type: string; payload: unknown }[] }>(token, "get_download", { id });
  const requested = detail.structuredContent?.events.find((e) => e.type === "download.requested");
  expect(requested?.payload).toMatchObject({ via: "mcp" });
  type Page = { rows: { id: number; state: string; release: Record<string, unknown> }[]; total: number };
  const active = await call<Page>(token, "list_downloads", { state: "downloading", limit: 50 });
  const row = active.structuredContent?.rows.find((r) => r.id === id);
  expect(row?.state).toBe("downloading");
  expect(row?.release).not.toHaveProperty("magnet");
  expect(active.structuredContent?.total).toBe(active.structuredContent?.rows.length);
});

test("a viewer's MCP client lists only the read-only tools", async () => {
  const tools = await connect(await mcpToken(VIEWER, await scopes()));
  expect(tools.length).toBeGreaterThan(0);
  expect(tools.filter((t) => !t.annotations.readOnlyHint).map((t) => t.name)).toEqual([]);
});

test("a token granted only library:read is asked for downloads:write by add_download and is refused on /api", async () => {
  const token = await mcpToken(OWNER, "library:read");
  await connect(token);
  const refused = await rpc(token, "tools/call", { name: "add_download", arguments: { imdbId: MOVIE.imdb_id } });
  expect(refused.status).toBe(403);
  expect(refused.headers.get("www-authenticate")).toContain("insufficient_scope");
  expect(refused.headers.get("www-authenticate")).toContain("downloads:write");
  const api = await fetch(`${d.url}/api/library`, { headers: { authorization: `Bearer ${token}` } });
  expect(api.status).toBe(401);
});
