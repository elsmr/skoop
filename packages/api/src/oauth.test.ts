import { afterAll, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { cliSecret, DEVICE_GRANT, openDb, parseConfig, signingKey, updateUser } from "@skoop/core";
import { unwrap } from "@skoop/core/test";
import { oauth } from "./oauth";
import type { DeviceAsk } from "@skoop/contract";

const root = mkdtempSync(join(tmpdir(), "skoop-oauth-"));
const config = unwrap(parseConfig({ library: { movies: join(root, "m"), series: join(root, "s") } }));
const db = unwrap(openDb(":memory:"));
const key = unwrap(await signingKey(join(root, "oauth.pem")));
const secret = unwrap(await cliSecret(join(root, "cli.secret")));
const asks: DeviceAsk[] = [];
const o = oauth({ db, config, key, cliSecret: secret, onDevicePending: (d) => asks.push(d) });
const guarded = {
  "/api/thing": {
    GET: o.guard("downloads:write", () => Response.json({ ok: true })),
    POST: o.guard("library:read", () => Response.json({ ok: true })),
  },
  "/api/who": { GET: o.guard("library:read", (_req, _srv, caller) => Response.json(caller)) },
  "/api/who-cli": { GET: o.guard("torrents", (_req, _srv, caller) => Response.json(caller)) },
};
const media = { "/media/x": { GET: o.guard("media:read", () => new Response("bytes"), { query: true }) } };
const server = Bun.serve({ port: 0, routes: { ...o.routes, ...guarded, ...media } });
const origin = `http://localhost:${server.port}`;
afterAll(() => server.stop(true));

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${origin}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers },
    body: JSON.stringify(body),
  });
const form = (path: string, fields: Record<string, string>) =>
  fetch(`${origin}${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
  });
const verifier = "a".repeat(43);
const challenge = new Bun.CryptoHasher("sha256").update(verifier).digest("base64url");
const authorizeUrl = (scope: string) =>
  `${origin}/oauth/authorize?${new URLSearchParams({
    response_type: "code",
    client_id: "skoop-web",
    redirect_uri: `${origin}/callback`,
    scope,
    state: "xyz",
    code_challenge: challenge,
    code_challenge_method: "S256",
  })}`;
type Tokens = { access_token: string; refresh_token: string; id_token?: string; scope: string };
const state: { cookie?: string; tokens?: Tokens } = {};
const cookie = () => ({ cookie: state.cookie ?? "" });
const granted = () => state.tokens ?? { access_token: "", refresh_token: "", scope: "" };
const locationOf = (res: Response) => new URL(res.headers.get("location") ?? "", origin);

test("claim: 8-symbol code, five misses rotate it, typed loosely it still matches", async () => {
  const first = o.setupToken() ?? "";
  expect(first).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
  const miss = () => post("/oauth/claim", { token: "nope", name: "elias", password: "correct horse" });
  for (let i = 0; i < 3; i++) expect((await miss()).status).toBe(403);
  expect((await post("/oauth/claim/check", { token: "nope" })).status).toBe(403);
  expect(o.setupToken()).toBe(first);
  expect((await miss()).status).toBe(403);
  const token = o.setupToken() ?? "";
  expect(token).not.toBe(first);
  expect((await post("/oauth/claim/check", { token: token.toLowerCase() })).status).toBe(204);
  expect(o.setupToken()).toBe(token);
  const loose = `${token.slice(0, 4)}-${token.slice(4)}`.toLowerCase().replace(/0/g, "o").replace(/1/g, "l");
  expect((await post("/oauth/claim", { token: loose, name: "elias", password: "short" })).status).toBe(400);
  const res = await post("/oauth/claim", { token: loose, name: "elias", password: "correct horse" });
  expect(res.status).toBe(201);
  expect(await res.json()).toEqual({ name: "elias", role: "owner" });
  state.cookie = res.headers.get("set-cookie")?.split(";")[0];
  expect(state.cookie).toStartWith("skoop_as=");
  expect(o.setupToken()).toBeUndefined();
  expect((await post("/oauth/claim", { token, name: "x", password: "correct horse" })).status).toBe(409);
  const status = await (await fetch(`${origin}/oauth/status`)).json();
  expect(status).toMatchObject({ claimable: false });
});

test("login needs same-origin and the right password", async () => {
  expect(
    (await post("/oauth/login", { name: "elias", password: "correct horse" }, { "sec-fetch-site": "cross-site" }))
      .status,
  ).toBe(403);
  expect((await post("/oauth/login", { name: "elias", password: "wrong" })).status).toBe(401);
  expect((await post("/oauth/login", { name: "elias", password: "correct horse" })).status).toBe(200);
});

test("authorize without a session bounces to /login and back", async () => {
  const res = await fetch(authorizeUrl("library:read"), { redirect: "manual" });
  expect(res.status).toBe(302);
  const to = locationOf(res);
  expect(to.pathname).toBe("/login");
  expect(to.searchParams.get("return")).toStartWith("/oauth/authorize?");
});

test("code + PKCE → tokens; scopes narrowed to the role; id_token on localhost", async () => {
  const res = await fetch(authorizeUrl("openid profile library:read downloads:write torrents"), {
    redirect: "manual",
    headers: cookie(),
  });
  expect(res.status).toBe(302);
  const back = locationOf(res);
  expect(back.origin + back.pathname).toBe(`${origin}/callback`);
  expect(back.searchParams.get("state")).toBe("xyz");
  const code = back.searchParams.get("code") ?? "";
  const bad = await form("/oauth/token", {
    grant_type: "authorization_code",
    client_id: "skoop-web",
    code,
    redirect_uri: `${origin}/callback`,
    code_verifier: "b".repeat(43),
  });
  expect(bad.status).toBe(400);
  const ok = await form("/oauth/token", {
    grant_type: "authorization_code",
    client_id: "skoop-web",
    code,
    redirect_uri: `${origin}/callback`,
    code_verifier: verifier,
  });
  expect(ok.status).toBe(200);
  const tokens: Tokens = await ok.json();
  expect(tokens.scope.split(" ").toSorted()).toEqual(["downloads:write", "library:read", "openid", "profile"]);
  expect(tokens.id_token).toBeString();
  state.tokens = tokens;
});

test("PKCE plain: refused on a secure origin, accepted on a plain-HTTP LAN origin", async () => {
  const plain = (at: string) =>
    `${origin}/oauth/authorize?${new URLSearchParams({
      response_type: "code",
      client_id: "skoop-web",
      redirect_uri: `${at}/callback`,
      scope: "downloads:write",
      state: "p",
      code_challenge: verifier,
      code_challenge_method: "plain",
    })}`;
  const local = await fetch(plain(origin), { redirect: "manual", headers: cookie() });
  expect(local.status).toBe(400);
  const lan = "http://192.168.1.7:5700";
  const res = await fetch(plain(lan), { redirect: "manual", headers: { ...cookie(), host: "192.168.1.7:5700" } });
  expect(res.status).toBe(302);
  const code = new URL(res.headers.get("location") ?? "", lan).searchParams.get("code") ?? "";
  expect(code).toBeString();
  const grant = await fetch(`${origin}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", host: "192.168.1.7:5700" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: "skoop-web",
      code,
      redirect_uri: `${lan}/callback`,
      code_verifier: verifier,
    }),
  });
  expect(grant.status).toBe(200);
  const { access_token }: Tokens = await grant.json();
  const api = await fetch(`${origin}/api/thing`, {
    headers: { host: "192.168.1.7:5700", authorization: `Bearer ${access_token}` },
  });
  expect(api.status).toBe(200);
});

test("guard: header bearer, scope check, query only where allowed", async () => {
  const { access_token } = granted();
  expect((await fetch(`${origin}/api/thing`)).status).toBe(401);
  const ok = await fetch(`${origin}/api/thing`, { headers: { authorization: `Bearer ${access_token}` } });
  expect(ok.status).toBe(200);
  expect(
    await (await fetch(`${origin}/api/who`, { headers: { authorization: `Bearer ${access_token}` } })).json(),
  ).toEqual({ userId: 1, origin, client: "skoop-web" });
  const q = await fetch(`${origin}/api/thing?access_token=${access_token}`);
  expect(q.status).toBe(401);
  expect((await fetch(`${origin}/media/x?access_token=${access_token}`)).status).toBe(403);
  const forged = await fetch(`${origin}/api/thing`, { headers: { authorization: `Bearer ${access_token}x` } });
  expect(forged.status).toBe(401);
  expect(forged.headers.get("www-authenticate")).toStartWith('Bearer error="invalid_token"');
});

test("refresh rotates, replay revokes the family, demotion narrows scope", async () => {
  const { refresh_token } = granted();
  unwrap(updateUser(db, 1, { role: "viewer" }));
  const first = await form("/oauth/token", { grant_type: "refresh_token", client_id: "skoop-web", refresh_token });
  expect(first.status).toBe(200);
  const next: Tokens = await first.json();
  expect(next.refresh_token).not.toBe(refresh_token);
  expect(next.scope.split(" ").toSorted()).toEqual(["library:read", "openid", "profile"]);
  const forbidden = await fetch(`${origin}/api/thing`, { headers: { authorization: `Bearer ${next.access_token}` } });
  expect(forbidden.status).toBe(403);
  expect(forbidden.headers.get("www-authenticate")).toContain('scope="downloads:write"');
  const replay = await form("/oauth/token", { grant_type: "refresh_token", client_id: "skoop-web", refresh_token });
  expect(replay.status).toBe(400);
  const burned = await form("/oauth/token", {
    grant_type: "refresh_token",
    client_id: "skoop-web",
    refresh_token: next.refresh_token,
  });
  expect(burned.status).toBe(400);
});

test("client_credentials: the cli gets its own scopes and nothing else", async () => {
  const basic = Buffer.from(`skoop-cli:${secret}`).toString("base64");
  const res = await fetch(`${origin}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", authorization: `Basic ${basic}` },
    body: new URLSearchParams({ grant_type: "client_credentials", scope: "torrents library:read users:write" }),
  });
  expect(res.status).toBe(200);
  const t: Tokens = await res.json();
  expect(t.scope).toBe("torrents library:read");
  expect(t.refresh_token).toBeUndefined();
  expect(
    await (await fetch(`${origin}/api/who-cli`, { headers: { authorization: `Bearer ${t.access_token}` } })).json(),
  ).toEqual({ origin, client: "skoop-cli" });
  const wrong = await form("/oauth/token", {
    grant_type: "client_credentials",
    client_id: "skoop-cli",
    client_secret: "nope",
  });
  expect(wrong.status).toBe(401);
});

test("discovery and jwks", async () => {
  const oidc = await (await fetch(`${origin}/.well-known/openid-configuration`)).json();
  expect(oidc).toMatchObject({ issuer: origin, token_endpoint: `${origin}/oauth/token` });
  const jwks: { keys: { kty: string }[] } = await (await fetch(`${origin}/oauth/jwks`)).json();
  expect(jwks.keys[0]?.kty).toBe("RSA");
  const status = await (await fetch(`${origin}/oauth/status`, { headers: cookie() })).json();
  expect(status).toEqual({ claimable: false, user: { name: "elias", role: "viewer" } });
});

test("token exchange: a long media-only token for stream URLs", async () => {
  const login = await post("/oauth/login", { name: "elias", password: "correct horse" });
  const fresh = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const res = await fetch(authorizeUrl("library:read media:read"), { redirect: "manual", headers: { cookie: fresh } });
  const code = locationOf(res).searchParams.get("code") ?? "";
  const tokens: Tokens = await (
    await form("/oauth/token", {
      grant_type: "authorization_code",
      client_id: "skoop-web",
      code,
      redirect_uri: `${origin}/callback`,
      code_verifier: verifier,
    })
  ).json();
  const swap = (scope: string, subject = tokens.access_token) =>
    form("/oauth/token", {
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      client_id: "skoop-web",
      subject_token: subject,
      subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
      scope,
    });
  expect((await swap("media:read downloads:write")).status).toBe(400);
  expect((await swap("media:read", "garbage")).status).toBe(400);
  const ok = await swap("media:read");
  expect(ok.status).toBe(200);
  const long: Tokens & { expires_in: number } = await ok.json();
  expect(long.scope).toBe("media:read");
  expect(long.refresh_token).toBeUndefined();
  expect(long.expires_in).toBeGreaterThan(11 * 3600);
  expect((await fetch(`${origin}/media/x?access_token=${long.access_token}`)).status).toBe(200);
  expect(
    (await fetch(`${origin}/api/thing`, { headers: { authorization: `Bearer ${long.access_token}` } })).status,
  ).toBe(403);
  expect((await swap("media:read", long.access_token)).status).toBe(400);
});

test("from its own page the web app gets cookies, not tokens", async () => {
  const login = await post("/oauth/login", { name: "elias", password: "correct horse" });
  const session = login.headers.get("set-cookie")?.split(";")[0] ?? "";
  const res = await fetch(authorizeUrl("library:read media:read"), {
    redirect: "manual",
    headers: { cookie: session },
  });
  const code = locationOf(res).searchParams.get("code") ?? "";
  const page = (fields: Record<string, string>, jarred = "") =>
    fetch(`${origin}/oauth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", "sec-fetch-site": "same-origin", cookie: jarred },
      body: new URLSearchParams({ client_id: "skoop-web", ...fields }),
    });
  const jar = (r: Response) =>
    r.headers
      .getSetCookie()
      .map((c) => c.split(";")[0] ?? "")
      .join("; ");
  const flags = (r: Response, name: string) => r.headers.getSetCookie().find((c) => c.startsWith(`${name}=`)) ?? "";

  const issued = await page({
    grant_type: "authorization_code",
    code,
    redirect_uri: `${origin}/callback`,
    code_verifier: verifier,
  });
  expect(issued.status).toBe(200);
  const body: Record<string, unknown> = await issued.json();
  expect(body.access_token).toBeUndefined();
  expect(body.refresh_token).toBeUndefined();
  expect(body.expires_in).toBeNumber();
  expect(flags(issued, "skoop_at")).toContain("Path=/;");
  expect(flags(issued, "skoop_at")).toContain("HttpOnly");
  expect(flags(issued, "skoop_rt")).toContain("Path=/oauth/token;");
  const cookies = jar(issued);

  // The cookie reads; it writes only from the page itself.
  expect((await fetch(`${origin}/media/x`, { headers: { cookie: cookies } })).status).toBe(200);
  expect((await fetch(`${origin}/api/thing`, { method: "POST", headers: { cookie: cookies } })).status).toBe(403);
  const same = { cookie: cookies, "sec-fetch-site": "same-origin" };
  expect((await fetch(`${origin}/api/thing`, { method: "POST", headers: same })).status).toBe(200);

  // Refresh and exchange take their tokens from the jar.
  const rotated = await page({ grant_type: "refresh_token" }, cookies);
  expect(rotated.status).toBe(200);
  expect(flags(rotated, "skoop_rt")).not.toBe(flags(issued, "skoop_rt"));
  const swapped = await page(
    {
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
      scope: "media:read",
    },
    jar(rotated),
  );
  expect(swapped.status).toBe(200);
  const long: Tokens = await swapped.json();
  expect(long.access_token).toBeString();
  expect(swapped.headers.getSetCookie()).toEqual([]);

  const out = await fetch(`${origin}/oauth/logout`, { method: "POST", headers: { cookie: jar(rotated) } });
  expect(
    out.headers
      .getSetCookie()
      .map((c) => c.slice(0, c.indexOf("=")))
      .toSorted(),
  ).toEqual(["skoop_as", "skoop_at", "skoop_rt"]);
  expect((await page({ grant_type: "refresh_token" }, jar(rotated))).status).toBe(400);
});

test("origins: unknown hosts refused, forwarded headers honoured and normalised", async () => {
  const listed = unwrap(
    parseConfig({
      library: { movies: join(root, "m"), series: join(root, "s") },
      daemon: { origins: ["https://Skoop.Example.com:443/", "http://192.168.1.7:5700"] },
    }),
  );
  expect(listed.daemon.origins).toEqual(["https://skoop.example.com", "http://192.168.1.7:5700"]);
  const strict = oauth({ db, config: listed, key, cliSecret: secret });
  const guardedX = { "/api/x": { GET: strict.guard("library:read", () => Response.json({})) } };
  const srv = Bun.serve({ port: 0, routes: { ...strict.routes, ...guardedX } });
  const at = `http://localhost:${srv.port}`;
  const bearer = { authorization: `Bearer ${granted().access_token}` };
  try {
    expect((await fetch(`${at}/.well-known/oauth-authorization-server`)).status).toBe(400);
    expect((await fetch(`${at}/api/x`, { headers: bearer })).status).toBe(400);
    const lan = await fetch(`${at}/.well-known/oauth-authorization-server`, { headers: { host: "192.168.1.7:5700" } });
    expect((await lan.json()).issuer).toBe("http://192.168.1.7:5700");
    const forwarded = await fetch(`${at}/.well-known/openid-configuration`, {
      headers: { "x-forwarded-host": "skoop.example.com, 10.0.0.1", "x-forwarded-proto": "https" },
    });
    expect((await forwarded.json()).issuer).toBe("https://skoop.example.com");
    const protoOnly = await fetch(`${at}/.well-known/openid-configuration`, {
      headers: { host: "skoop.example.com", "x-forwarded-proto": "https" },
    });
    expect((await protoOnly.json()).issuer).toBe("https://skoop.example.com");
    const forged = { method: "POST", headers: { "x-forwarded-host": "evil.example" } };
    expect((await fetch(`${at}/oauth/login`, forged)).status).toBe(400);
  } finally {
    await srv.stop(true);
  }
});

test("a TV on the daemon's own address: the origin is welcome unlisted, with a token minted for it", async () => {
  const ip = Object.values(networkInterfaces())
    .flat()
    .find((a) => a?.family === "IPv4")?.address;
  if (!ip) return;
  const listed = unwrap(
    parseConfig({
      library: { movies: join(root, "m"), series: join(root, "s") },
      daemon: { listen: "0.0.0.0:5700", origins: ["https://skoop.example.com"] },
    }),
  );
  const strict = oauth({ db, config: listed, key, cliSecret: secret });
  const routes = { "/media/x": { GET: strict.guard("media:read", () => Response.json({}), { query: true }) } };
  const srv = Bun.serve({ port: 0, routes: { ...strict.routes, ...routes } });
  const at = `http://localhost:${srv.port}`;
  const own = `http://${ip}:5700`;
  const tv = { host: `${ip}:5700` };
  try {
    const minted = await strict.mediaToken(own, { userId: 1 });
    expect((await fetch(`${at}/media/x?access_token=${minted}`, { headers: tv })).status).toBe(200);
    const elsewhere = await fetch(`${at}/media/x?access_token=${minted}`, {
      headers: { host: "skoop.example.com", "x-forwarded-proto": "https" },
    });
    expect(elsewhere.status).toBe(401);
    expect((await fetch(`${at}/media/x`, { headers: { host: `${ip}:7789` } })).status).toBe(400);
  } finally {
    await srv.stop(true);
  }
});

test("device code: the TV polls, a signed-in person types the code, tokens follow the role", async () => {
  const asked = await form("/oauth/device_authorization", {
    client_id: "skoop-tv",
    device_id: "tv-1",
    device_name: "Living room",
  });
  expect(asked.status).toBe(200);
  const dev: { device_code: string; user_code: string; verification_uri: string; interval: number } =
    await asked.json();
  expect(dev.user_code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  expect(dev.verification_uri).toBe(`${origin}/activate`);
  expect(asks.at(-1)).toEqual({
    code: dev.user_code.replace("-", "").slice(0, 6),
    device: { id: "tv-1", name: "Living room" },
  });
  expect((await form("/oauth/device_authorization", { client_id: "skoop-web" })).status).toBe(401);

  const poll = () =>
    form("/oauth/token", { grant_type: DEVICE_GRANT, client_id: "skoop-tv", device_code: dev.device_code });
  const pending = await poll();
  expect(pending.status).toBe(400);
  expect((await pending.json()).error).toBe("authorization_pending");
  expect((await (await poll()).json()).error).toBe("slow_down");
  const unknown = await form("/oauth/token", { grant_type: DEVICE_GRANT, client_id: "skoop-tv", device_code: "nope" });
  expect((await unknown.json()).error).toBe("invalid_grant");

  // Looking up and deciding need the login session, from this origin.
  expect((await fetch(`${origin}/oauth/device?code=${dev.user_code}`)).status).toBe(401);
  const typed = dev.user_code.toLowerCase().replace("-", " ");
  const look = await fetch(`${origin}/oauth/device?code=${encodeURIComponent(typed)}`, { headers: cookie() });
  expect(look.status).toBe(200);
  expect(await look.json()).toEqual({
    client: "skoop tv",
    code: dev.user_code,
    device: { id: "tv-1", name: "Living room" },
  });
  expect((await fetch(`${origin}/oauth/device?code=ZZZZ-ZZZZ`, { headers: cookie() })).status).toBe(404);
  expect((await post("/oauth/device", { code: typed, approve: true }, { "sec-fetch-site": "cross-site" })).status).toBe(
    403,
  );
  expect((await post("/oauth/device", { code: typed, approve: true })).status).toBe(401);
  expect((await post("/oauth/device", { code: typed, approve: true }, cookie())).status).toBe(204);
  expect((await post("/oauth/device", { code: typed, approve: true }, cookie())).status).toBe(404);

  const ok = await poll();
  expect(ok.status).toBe(200);
  const tokens: Tokens = await ok.json();
  // elias was demoted to viewer above; the TV gets no more than that.
  expect(tokens.scope.split(" ").toSorted()).toEqual(
    ["account", "library:read", "media:read", "openid", "profile", "watch"].toSorted(),
  );
  const who = await fetch(`${origin}/api/who`, { headers: { authorization: `Bearer ${tokens.access_token}` } });
  expect(await who.json()).toEqual({ userId: 1, origin, client: "skoop-tv" });
  expect((await poll()).status).toBe(400);
  const refreshed = await form("/oauth/token", {
    grant_type: "refresh_token",
    client_id: "skoop-tv",
    refresh_token: tokens.refresh_token,
  });
  expect(refreshed.status).toBe(200);

  const declined = await form("/oauth/device_authorization", { client_id: "skoop-tv" });
  const dev2: { device_code: string; user_code: string } = await declined.json();
  expect((await post("/oauth/device", { code: dev2.user_code, approve: false }, cookie())).status).toBe(204);
  const denied = await form("/oauth/token", {
    grant_type: DEVICE_GRANT,
    client_id: "skoop-tv",
    device_code: dev2.device_code,
  });
  expect((await denied.json()).error).toBe("access_denied");
});

test("device code: the same TV signing in again ends its earlier session", async () => {
  const signIn = async (): Promise<Tokens> => {
    const asked = await form("/oauth/device_authorization", {
      client_id: "skoop-tv",
      device_id: "tv-again",
      device_name: "Living room",
    });
    const dev: { device_code: string; user_code: string } = await asked.json();
    expect((await post("/oauth/device", { code: dev.user_code, approve: true }, cookie())).status).toBe(204);
    const issued = await form("/oauth/token", {
      grant_type: DEVICE_GRANT,
      client_id: "skoop-tv",
      device_code: dev.device_code,
    });
    expect(issued.status).toBe(200);
    return issued.json();
  };
  const refresh = (t: Tokens) =>
    form("/oauth/token", { grant_type: "refresh_token", client_id: "skoop-tv", refresh_token: t.refresh_token });

  const before = await signIn();
  const after = await signIn();
  expect((await refresh(before)).status).toBe(400);
  expect((await refresh(after)).status).toBe(200);
});
