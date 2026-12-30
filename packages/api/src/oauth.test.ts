import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import {
  CIMD_SCOPES,
  cliSecret,
  CLIENTS,
  configureLog,
  createUser,
  decideDeviceCode,
  deleteUser,
  DEVICE_GRANT,
  getSession,
  getUserByName,
  hashPassword,
  linkIdentity,
  listAppGrants,
  listUsers,
  openDb,
  parseConfig,
  revokeUserAuth,
  signingKey,
  signInIdentity,
  updateUser,
} from "@skoop/core";
import { unwrap } from "@skoop/core/test";
import { addressOf, failureWindow, oauth } from "./oauth";
import { type DeviceAsk, type Role, SCOPE_GROUPS, SCOPES } from "@skoop/contract";

const root = mkdtempSync(join(tmpdir(), "skoop-oauth-"));
const lines: Record<string, unknown>[] = [];
configureLog({ sinks: [(level, msg, fields) => lines.push({ level, msg, ...fields })], level: "debug" });
afterAll(() => configureLog({ sinks: [], level: "info" }));
const logged = (msg: string) => lines.filter((l) => l.msg === msg);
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
const idOf = (name: string) => unwrap(getUserByName(db, name))?.id;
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

test("setup code file: current before any response is served, a rotating 403 included, and gone once claimed", async () => {
  const file = join(root, "setup.code");
  const fresh = oauth({ db: unwrap(openDb(":memory:")), config, key, cliSecret: secret, setupFile: file });
  const read = () => readFileSync(file, "utf8").trim();
  expect(read()).toBe(fresh.setupToken() ?? "");
  const own = Bun.serve({ port: 0, routes: fresh.routes });
  const claim = (token: string) =>
    fetch(`http://localhost:${own.port}/oauth/claim`, {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ token, name: "elias", password: "correct horse" }),
    });
  const first = read();
  for (let i = 0; i < 5; i++) expect((await claim("nope")).status).toBe(403);
  expect(read()).not.toBe(first);
  expect(read()).toBe(fresh.setupToken() ?? "");
  expect((await claim(read())).status).toBe(201);
  expect(existsSync(file)).toBe(false);
  await own.stop(true);
});

// An install of its own holding only a viewer, as `skoop library import` can leave it.
const viewerOnly = () => {
  const viewers = unwrap(openDb(":memory:"));
  const lena = unwrap(createUser(viewers, { name: "lena", role: "viewer" }));
  const own = oauth({ db: viewers, config, key, cliSecret: secret });
  const srv = Bun.serve({ port: 0, routes: own.routes });
  const claim = (name: string) =>
    fetch(`http://localhost:${srv.port}/oauth/claim`, {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ token: own.setupToken() ?? "", name, password: "correct horse" }),
    });
  const claimable = async () => (await (await fetch(`http://localhost:${srv.port}/oauth/status`)).json()).claimable;
  return { db: viewers, lena, srv, claim, claimable };
};

test("claim: an install with users but no owner is still claimable", async () => {
  const { srv, claim, claimable } = viewerOnly();
  expect(await claimable()).toBe(true);
  const res = await claim("elias");
  expect(res.status).toBe(201);
  expect(await res.json()).toEqual({ name: "elias", role: "owner" });
  expect(await claimable()).toBe(false);
  await srv.stop(true);
});

test("claim: an existing user's name is refused, that user is unchanged and the code still works", async () => {
  const { db: viewers, lena, srv, claim } = viewerOnly();
  const res = await claim("lena");
  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: "a user named lena already exists; choose another username" });
  expect(unwrap(getUserByName(viewers, "lena"))).toEqual(lena);
  expect((await claim("elias")).status).toBe(201);
  await srv.stop(true);
});

test("claim: of two at once with the right code, one makes the owner", async () => {
  const { db: viewers, srv, claim } = viewerOnly();
  const both = await Promise.all([claim("elias"), claim("mallory")]);
  expect(both.map((r) => r.status).toSorted((a, b) => a - b)).toEqual([201, 409]);
  expect(unwrap(listUsers(viewers)).filter((u) => u.role === "owner")).toHaveLength(1);
  await srv.stop(true);
});

test("login needs same-origin and the right password", async () => {
  expect(
    (await post("/oauth/login", { name: "elias", password: "correct horse" }, { "sec-fetch-site": "cross-site" }))
      .status,
  ).toBe(403);
  expect((await post("/oauth/login", { name: "elias", password: "wrong" })).status).toBe(401);
  expect((await post("/oauth/login", { name: "elias", password: "correct horse" })).status).toBe(200);
});

test("addressOf: X-Forwarded-For counts only behind origins and from a peer where a proxy can be", () => {
  const req = new Request("http://x/", { headers: { "x-forwarded-for": "spoofed, 198.51.100.7" } });
  expect(addressOf(req, "127.0.0.1", true)).toBe("198.51.100.7");
  expect(addressOf(req, "172.18.0.2", true)).toBe("198.51.100.7");
  expect(addressOf(req, "8.8.8.8", true)).toBe("8.8.8.8");
  expect(addressOf(req, "127.0.0.1", false)).toBe("127.0.0.1");
  const junk = new Request("http://x/", { headers: { "x-forwarded-for": "x".repeat(9000) } });
  expect(addressOf(junk, "127.0.0.1", true)).toBe("127.0.0.1");
});

test("failureWindow: at its key limit it forgets the longest-quiet key; failures age out or are forgiven", async () => {
  const full = failureWindow(1, 60_000, 2);
  for (const k of ["a", "b", "c"]) full.fail(k);
  expect([full.retryAfter("a"), full.retryAfter("b"), full.retryAfter("c")]).toEqual([undefined, 60, 60]);
  const brief = failureWindow(2, 20, 10);
  brief.fail("x");
  brief.fail("x");
  expect(brief.retryAfter("x")).toBe(1);
  brief.forgive("x");
  expect(brief.retryAfter("x")).toBeUndefined();
  brief.fail("x");
  await Bun.sleep(30);
  expect(brief.retryAfter("x")).toBeUndefined();
});

// Behind a proxy, so each test's callers can come from addresses of their own.
const proxiedConfig = unwrap(
  parseConfig({
    library: { movies: join(root, "m"), series: join(root, "s") },
    daemon: { origins: ["https://skoop.example.com"] },
  }),
);
const freshServers: Bun.Server<unknown>[] = [];
afterAll(() => Promise.all(freshServers.map((s) => s.stop(true))));
const serveFresh = (cfg = proxiedConfig) => {
  const fresh = oauth({ db, config: cfg, key, cliSecret: secret });
  const srv = Bun.serve({ port: 0, routes: fresh.routes });
  freshServers.push(srv);
  // `hops` is X-Forwarded-For as the nearest proxy passes it on: the caller's own claims, then the address it saw.
  return (path: string, body: unknown, hops?: string) =>
    fetch(`http://localhost:${srv.port}${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "sec-fetch-site": "same-origin",
        "x-forwarded-host": "skoop.example.com",
        "x-forwarded-proto": "https",
        ...(hops ? { "x-forwarded-for": hops } : {}),
      },
      body: JSON.stringify(body),
    });
};
const retryAfter = (res: Response) => Number(res.headers.get("retry-after"));

// Each of these hashes passwords many times over, which takes seconds on a busy
// machine; hence their timeouts.
test("login: ten failures lock a name from any address, counted before argon2 so parallel guesses stop too", async () => {
  const send = serveFresh();
  unwrap(createUser(db, { name: "lena", role: "viewer", passwordHash: await hashPassword("correct horse") }));
  const guesses = await Promise.all(
    Array.from({ length: 20 }, (_, i) =>
      send("/oauth/login", { name: "lena", password: `guess ${i}` }, `203.0.113.${i}`),
    ),
  );
  expect(guesses.map((r) => r.status).toSorted((a, b) => a - b)).toEqual([
    ...Array(10).fill(401),
    ...Array(10).fill(429),
  ]);
  for (const r of guesses.filter((g) => g.status === 429)) {
    expect(retryAfter(r)).toBeGreaterThan(0);
    expect(retryAfter(r)).toBeLessThanOrEqual(15 * 60);
  }
  const right = await send("/oauth/login", { name: "LENA", password: "correct horse" }, "203.0.113.99");
  expect(right.status).toBe(429);
}, 60_000);

test("login: a password replaced while it was being checked no longer gets anyone in", async () => {
  const own = unwrap(openDb(":memory:"));
  const user = unwrap(createUser(own, { name: "eve", role: "owner", passwordHash: await hashPassword("stolen one") }));
  const srv = Bun.serve({ port: 0, routes: oauth({ db: own, config, key, cliSecret: secret }).routes });
  const answer = fetch(`http://localhost:${srv.port}/oauth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify({ name: "eve", password: "stolen one" }),
  });
  await Bun.sleep(10);
  unwrap(updateUser(own, user.id, { passwordHash: "another" }));
  unwrap(revokeUserAuth(own, user.id));
  expect((await answer).status).toBe(401);
  expect(own.$client.query("SELECT * FROM sessions").all()).toEqual([]);
  await srv.stop(true);
});

test("login: a success clears its name's count", async () => {
  const send = serveFresh();
  unwrap(createUser(db, { name: "lou", role: "viewer", passwordHash: await hashPassword("correct horse") }));
  const wrong = () => send("/oauth/login", { name: "lou", password: "wrong" }, "192.0.2.1");
  for (let i = 0; i < 9; i++) expect((await wrong()).status).toBe(401);
  expect((await send("/oauth/login", { name: "lou", password: "correct horse" }, "192.0.2.1")).status).toBe(200);
  for (let i = 0; i < 10; i++) expect((await wrong()).status).toBe(401);
  expect((await wrong()).status).toBe(429);
}, 60_000);

test("login and claim: thirty failures lock the address the proxy saw, whatever the caller put before it", async () => {
  const send = serveFresh();
  const from = (i: number) => `10.9.8.${i}, 198.51.100.1`;
  const misses = await Promise.all(
    Array.from({ length: 31 }, (_, i) => send("/oauth/login", { name: `nobody-${i}`, password: "x" }, from(i))),
  );
  expect(misses.map((r) => r.status).toSorted((a, b) => a - b)).toEqual([...Array(30).fill(401), 429]);
  expect((await send("/oauth/login", { name: "someone", password: "x" }, from(99))).status).toBe(429);
  expect((await send("/oauth/claim/check", { token: "ABCD1234" }, from(99))).status).toBe(429);
  expect((await send("/oauth/login", { name: "someone", password: "x" }, "198.51.100.2")).status).toBe(401);
}, 60_000);

test("login without a proxy: X-Forwarded-For is the caller's to write, so it is not their address", async () => {
  const send = serveFresh(config);
  const misses = await Promise.all(
    Array.from({ length: 31 }, (_, i) => send("/oauth/login", { name: `stranger-${i}`, password: "x" }, `10.0.0.${i}`)),
  );
  expect(misses.map((r) => r.status).toSorted((a, b) => a - b)).toEqual([...Array(30).fill(401), 429]);
}, 60_000);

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
  ).toEqual({ userId: idOf("elias"), origin, client: "skoop-web" });
  const q = await fetch(`${origin}/api/thing?access_token=${access_token}`);
  expect(q.status).toBe(401);
  expect((await fetch(`${origin}/media/x?access_token=${access_token}`)).status).toBe(403);
  const forged = await fetch(`${origin}/api/thing`, { headers: { authorization: `Bearer ${access_token}x` } });
  expect(forged.status).toBe(401);
  expect(forged.headers.get("www-authenticate")).toStartWith('Bearer error="invalid_token"');
});

test("refresh rotates, replay revokes the family, demotion narrows scope", async () => {
  const { refresh_token } = granted();
  // By hand: they are the only owner, whom updateUser would keep.
  db.$client.run("UPDATE users SET role = 'viewer' WHERE name = 'elias'");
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

test("client_credentials: a wrong secret of the right length is refused, also one that is not ASCII", async () => {
  for (const wrong of ["x", "é"]) {
    const res = await form("/oauth/token", {
      grant_type: "client_credentials",
      client_id: "skoop-cli",
      client_secret: wrong.repeat(secret.length),
    });
    expect([wrong, res.status]).toEqual([wrong, 401]);
  }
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
  expect(status).toEqual({ claimable: true, user: { name: "elias", role: "viewer" } });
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

test("token exchange: refused once the sign-in was revoked or its user deleted, not when a refresh came just before", async () => {
  const noor = unwrap(
    createUser(db, { name: "noor", role: "viewer", passwordHash: await hashPassword("correct horse") }),
  );
  const signedIn = async (): Promise<Tokens> => {
    const login = await post("/oauth/login", { name: "noor", password: "correct horse" });
    const res = await fetch(authorizeUrl("library:read media:read"), {
      redirect: "manual",
      headers: { cookie: login.headers.get("set-cookie")?.split(";")[0] ?? "" },
    });
    const code = locationOf(res).searchParams.get("code") ?? "";
    const redeem = { redirect_uri: `${origin}/callback`, code_verifier: verifier };
    return (
      await form("/oauth/token", { grant_type: "authorization_code", client_id: "skoop-web", code, ...redeem })
    ).json();
  };
  const refresh = async (t: Tokens): Promise<Tokens> =>
    (
      await form("/oauth/token", {
        grant_type: "refresh_token",
        client_id: "skoop-web",
        refresh_token: t.refresh_token,
      })
    ).json();
  const swap = async (t: Tokens) => {
    const res = await form("/oauth/token", {
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      client_id: "skoop-web",
      subject_token: t.access_token,
      subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
      scope: "media:read",
    });
    const body: { error?: string } = await res.json();
    return body.error ?? res.status;
  };

  const laptop = await signedIn();
  const phone = await signedIn();
  const phoneNext = await refresh(phone);
  expect([await swap(phone), await swap(phoneNext)]).toEqual([200, 200]);

  // Signing the phone out ends its whole line, and only its.
  await form("/oauth/revoke", { client_id: "skoop-web", token: phoneNext.refresh_token });
  expect([await swap(phone), await swap(phoneNext), await swap(laptop)]).toEqual([
    "invalid_grant",
    "invalid_grant",
    200,
  ]);

  // What a new password does.
  unwrap(revokeUserAuth(db, noor.id));
  expect(await swap(laptop)).toBe("invalid_grant");

  const last = await signedIn();
  expect(await swap(last)).toBe(200);
  unwrap(deleteUser(db, noor.id));
  expect(await swap(last)).toBe("invalid_grant");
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
  // CORS opens the endpoint to other origins, not the jar.
  const elsewhere = await fetch(`${origin}/oauth/token`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "sec-fetch-site": "cross-site",
      origin: "https://evil.example",
      cookie: jar(rotated),
    },
    body: new URLSearchParams({ client_id: "skoop-web", grant_type: "refresh_token" }),
  });
  expect(elsewhere.status).toBe(400);
  expect(elsewhere.headers.getSetCookie()).toEqual([]);
  expect(elsewhere.headers.has("access-control-allow-credentials")).toBe(false);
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
});

// Keeps cookies as a browser does, each sent only to its own path, and follows a redirected POST.
const browser = () => {
  const kept = new Map<string, Bun.Cookie>();
  const go = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const cookies = [...kept.values()].filter(
      (c) => c.path === "/" || path === c.path || path.startsWith(`${c.path}/`),
    );
    const headers = new Headers(init.headers);
    headers.set("sec-fetch-site", "same-origin");
    headers.set("cookie", cookies.map((c) => `${c.name}=${c.value}`).join("; "));
    const res = await fetch(`${origin}${path}`, { ...init, redirect: "manual", headers });
    for (const c of res.headers.getSetCookie().map((raw) => Bun.Cookie.parse(raw)))
      if (c.maxAge === 0) kept.delete(c.name + c.path);
      else kept.set(c.name + c.path, c);
    return res.status === 307 ? go(res.headers.get("location") ?? "", init) : res;
  };
  const token = (fields: Record<string, string>) =>
    go("/oauth/token", { method: "POST", body: new URLSearchParams({ client_id: "skoop-web", ...fields }) });
  return {
    signIn: async (name: string) => {
      const login = { method: "POST", body: JSON.stringify({ name, password: "correct horse" }) };
      expect((await go("/oauth/login", login)).status).toBe(200);
      const asked = await go(authorizeUrl(SCOPES.join(" ")).slice(origin.length));
      const code = locationOf(asked).searchParams.get("code") ?? "";
      const redeem = { redirect_uri: `${origin}/callback`, code_verifier: verifier };
      expect((await token({ grant_type: "authorization_code", code, ...redeem })).status).toBe(200);
    },
    refresh: async () => (await token({ grant_type: "refresh_token" })).status,
    logout: () => go("/oauth/logout", { method: "POST" }),
    cookies: () => [...kept.keys()],
    held: (name: string) => [...kept.values()].find((c) => c.name === name)?.value ?? "",
  };
};
// What a token still does, whoever holds it.
const refreshes = async (refresh_token: string) =>
  (await form("/oauth/token", { grant_type: "refresh_token", client_id: "skoop-web", refresh_token })).status;

test("logout: ends this browser's session and its whole token family, not the person's other browser", async () => {
  unwrap(createUser(db, { name: "ines", role: "viewer", passwordHash: await hashPassword("correct horse") }));
  const laptop = browser();
  const phone = browser();
  await laptop.signIn("ines");
  await phone.signIn("ines");
  const session = laptop.held("skoop_as");
  const first = laptop.held("skoop_rt");
  expect(await laptop.refresh()).toBe(200);
  const second = laptop.held("skoop_rt");
  expect(second).not.toBe(first);

  expect((await laptop.logout()).status).toBe(200);
  expect(laptop.cookies()).toEqual([]);
  expect(unwrap(getSession(db, session))).toBeUndefined();
  expect(await refreshes(second)).toBe(400);
  expect(await phone.refresh()).toBe(200);

  // Again, with nothing left to end.
  expect((await laptop.logout()).status).toBe(200);
});

test("logout: a refresh answered just before does not leave the token it made alive", async () => {
  const tab = browser();
  await tab.signIn("ines");
  const sent = `skoop_rt=${tab.held("skoop_rt")}`;
  expect(await tab.refresh()).toBe(200);
  const out = await fetch(`${origin}/oauth/token/logout`, {
    method: "POST",
    headers: { "sec-fetch-site": "same-origin", cookie: sent },
  });
  expect(out.status).toBe(200);
  expect(await tab.refresh()).toBe(400);
});

test("logout: another site cannot sign someone out", async () => {
  const tab = browser();
  await tab.signIn("ines");
  const jar = ["skoop_as", "skoop_rt"].map((name) => `${name}=${tab.held(name)}`).join("; ");
  const foreign: Record<string, string>[] = [
    { "sec-fetch-site": "cross-site" },
    { "sec-fetch-site": "same-site" },
    { origin: "http://evil" },
  ];
  for (const from of foreign) {
    const res = await fetch(`${origin}/oauth/logout`, { method: "POST", headers: { ...from, cookie: jar } });
    expect([res.status, res.headers.getSetCookie()]).toEqual([403, []]);
  }
  expect(await tab.refresh()).toBe(200);
});

// What `token` gets on routes needing library:read, downloads:write and media:read.
const reaches = (token: string) =>
  Promise.all(
    [`${origin}/api/who`, `${origin}/api/thing`, `${origin}/media/x`].map(
      async (at) => (await fetch(at, { headers: { authorization: `Bearer ${token}` } })).status,
    ),
  );
const mediaOf = async (subject_token: string): Promise<string> => {
  const swapped: Tokens = await (
    await form("/oauth/token", {
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      client_id: "skoop-web",
      subject_token,
      subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
      scope: "media:read",
    })
  ).json();
  return swapped.access_token;
};
const plays = async (token: string) => (await fetch(`${origin}/media/x?access_token=${token}`)).status;
const signedIn = async (name: string, role: Role) => {
  const user = unwrap(createUser(db, { name, role, passwordHash: await hashPassword("correct horse") }));
  const tab = browser();
  await tab.signIn(name);
  const access = tab.held("skoop_at");
  const cast = await o.mediaToken(origin, { userId: user.id });
  return { user, tab, access, stream: await mediaOf(access), cast };
};

test("a deleted person's tokens are refused at once, those for media and a cast too", async () => {
  const { user, access, stream, cast } = await signedIn("gone", "manager");
  expect(await reaches(access)).toEqual([200, 200, 200]);
  expect([await plays(stream), await plays(cast)]).toEqual([200, 200]);
  unwrap(deleteUser(db, user.id));
  expect(await reaches(access)).toEqual([401, 401, 401]);
  expect([await plays(stream), await plays(cast)]).toEqual([401, 401]);
});

test("someone turned off: no way in and nothing they hold works, until they are on again", async () => {
  const { user, tab, access, stream, cast } = await signedIn("off", "viewer");
  const there = { issuer: "https://id.example", subject: "off" };
  unwrap(linkIdentity(db, user.id, there));
  const poll = (device_code: string) =>
    form("/oauth/token", { grant_type: DEVICE_GRANT, client_id: "skoop-tv", device_code });
  // A TV they have approved, which has not come for its tokens yet.
  const approved = async (): Promise<string> => {
    const asked: { device_code: string; user_code: string } = await (
      await form("/oauth/device_authorization", { client_id: "skoop-tv" })
    ).json();
    unwrap(decideDeviceCode(db, asked.user_code.replace("-", ""), user.id, true));
    return asked.device_code;
  };
  const swap = () =>
    form("/oauth/token", {
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      client_id: "skoop-web",
      subject_token: access,
      subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
    });
  const held = async () => [
    (await reaches(access))[0],
    await plays(stream),
    await plays(cast),
    (await swap()).status,
    locationOf(
      await fetch(authorizeUrl("library:read"), {
        redirect: "manual",
        headers: { cookie: `skoop_as=${tab.held("skoop_as")}` },
      }),
    ).pathname,
  ];
  const enters = async () => [
    (await post("/oauth/login", { name: "off", password: "correct horse" }, { "sec-fetch-site": "same-origin" }))
      .status,
    unwrap(signInIdentity(db, there)).kind,
  ];
  const offBy = (list: string) => db.$client.run(`UPDATE users SET off_by = '${list}' WHERE id = ${user.id}`);
  const [first, second] = [await approved(), await approved()];
  expect([await held(), await enters()]).toEqual([
    [200, 200, 200, 200, "/callback"],
    [200, "in"],
  ]);

  // By the mark alone, with every sign-in still on record: each way asks for itself.
  offBy('["owner"]');
  const shut = [401, 401, 401, 400, "/login"];
  expect([await held(), await enters()]).toEqual([shut, [401, "off"]]);
  expect((await poll(first)).status).not.toBe(200);
  expect(await tab.refresh()).not.toBe(200);
  expect(logged("login refused").at(-1)).toMatchObject({ name: "off", off_by: "owner" });
  offBy("[]");
  expect(await held()).toEqual([200, 200, 200, 200, "/callback"]);

  expect(unwrap(updateUser(db, user.id, { turn: { off: "owner" } })).active).toBe(false);
  expect([await held(), await enters()]).toEqual([shut, [401, "off"]]);
  // On again they start over; only a cast's token, which is the person's and no sign-in's, goes on.
  unwrap(updateUser(db, user.id, { turn: { on: ["owner"] } }));
  expect([await held(), await enters()]).toEqual([
    [401, 401, 200, 400, "/login"],
    [200, "in"],
  ]);
  expect([(await poll(second)).status, await tab.refresh()]).toEqual([400, 400]);
});

test("a demoted person's token keeps only what the new role allows; a promoted one's gains nothing until refreshed", async () => {
  const { user, tab, access } = await signedIn("demoted", "manager");
  unwrap(updateUser(db, user.id, { role: "viewer" }));
  expect(await reaches(access)).toEqual([200, 403, 200]);
  expect(await tab.refresh()).toBe(200);
  const narrow = tab.held("skoop_at");
  unwrap(updateUser(db, user.id, { role: "owner" }));
  expect(await reaches(narrow)).toEqual([200, 403, 200]);
});

test("signing a browser out refuses its access token at once; its media tokens, a cast and another browser go on", async () => {
  const { user, tab, access, stream, cast } = await signedIn("leaving", "owner");
  const other = browser();
  await other.signIn("leaving");
  await tab.logout();
  expect(await reaches(access)).toEqual([401, 401, 401]);
  expect(await reaches(other.held("skoop_at"))).toEqual([200, 200, 200]);
  expect([await plays(stream), await plays(cast)]).toEqual([200, 200]);

  // What a new password does.
  unwrap(revokeUserAuth(db, user.id));
  expect(await reaches(other.held("skoop_at"))).toEqual([401, 401, 401]);
  expect([await plays(stream), await plays(cast)]).toEqual([401, 200]);
});

test("a token replaced by a refresh works until it expires: a player may still be sending it", async () => {
  const { tab, access } = await signedIn("watching", "owner");
  expect(await tab.refresh()).toBe(200);
  expect(await reaches(access)).toEqual([200, 200, 200]);
});

test("a replaced refresh token that comes back ends the whole sign-in at once, access token included", async () => {
  const { tab } = await signedIn("robbed", "owner");
  const stolen = tab.held("skoop_rt");
  expect(await tab.refresh()).toBe(200);
  expect(await refreshes(stolen)).toBe(400);
  expect(await reaches(tab.held("skoop_at"))).toEqual([401, 401, 401]);
  expect(await tab.refresh()).toBe(400);
});

test("a sign-in that cannot be looked up is refused, as a fault rather than a reason to sign in again", async () => {
  const broken = unwrap(openDb(":memory:"));
  const own = oauth({ db: broken, config, key, cliSecret: secret });
  const user = unwrap(createUser(broken, { name: "elias", role: "owner" }));
  const cast = await own.mediaToken(origin, { userId: user.id });
  const basic = Buffer.from(`skoop-cli:${secret}`).toString("base64");
  const issued = await own.routes["/oauth/token"].POST?.(
    new Request(`${origin}/oauth/token`, {
      method: "POST",
      headers: { authorization: `Basic ${basic}` },
      body: new URLSearchParams({ grant_type: "client_credentials", scope: "library:read" }),
    }),
    server,
  );
  const granting: Partial<Tokens> = issued ? await issued.json() : {};
  const withRow = granting.access_token ?? "";
  const ask = async (token: string) => {
    const a = await own.authenticate(new Request(`${origin}/media/x?access_token=${token}`), "api", { query: true });
    return a instanceof Response ? a.status : a.scopes;
  };
  expect([await ask(cast), await ask(withRow)]).toEqual([["media:read"], ["library:read"]]);
  broken.$client.close();
  expect([await ask(cast), await ask(withRow)]).toEqual([503, 503]);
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
    const proxied = { "x-forwarded-host": "skoop.example.com", "x-forwarded-proto": "https" };
    const as = await (await fetch(`${at}/.well-known/oauth-authorization-server`, { headers: proxied })).json();
    expect(as).toMatchObject({
      issuer: "https://skoop.example.com",
      authorization_endpoint: "https://skoop.example.com/oauth/authorize",
      token_endpoint: "https://skoop.example.com/oauth/token",
    });
    const refused = await strict.authenticate(new Request(`${at}/mcp`, { headers: proxied }), "mcp");
    expect(refused instanceof Response ? refused.headers.get("www-authenticate") : "").toContain(
      'resource_metadata="https://skoop.example.com/.well-known/oauth-protected-resource/mcp"',
    );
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
    const minted = await strict.mediaToken(own, { userId: idOf("elias") });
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
    client: "Skoop TV",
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
  expect(await who.json()).toEqual({ userId: idOf("elias"), origin, client: "skoop-tv" });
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

test("device code: an address may have five sign-ins waiting; a sixth is told to slow down and prompts no one", async () => {
  const prompts: DeviceAsk[] = [];
  const fresh = oauth({ db, config: proxiedConfig, key, cliSecret: secret, onDevicePending: (d) => prompts.push(d) });
  const srv = Bun.serve({ port: 0, routes: fresh.routes });
  freshServers.push(srv);
  const ask = (hops: string) =>
    fetch(`http://localhost:${srv.port}/oauth/device_authorization`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-forwarded-host": "skoop.example.com",
        "x-forwarded-proto": "https",
        "x-forwarded-for": hops,
      },
      body: new URLSearchParams({ client_id: "skoop-tv", device_id: "spam", device_name: "Click here" }),
    });
  for (let i = 0; i < 5; i++) expect((await ask(`10.1.1.${i}, 198.51.100.7`)).status).toBe(200);
  const sixth = await ask("10.1.1.99, 198.51.100.7");
  expect(sixth.status).toBe(429);
  expect((await sixth.json()).error).toBe("slow_down");
  expect(retryAfter(sixth)).toBeGreaterThan(0);
  expect(retryAfter(sixth)).toBeLessThanOrEqual(10 * 60);
  expect(prompts.length).toBe(5);
  expect((await ask("198.51.100.8")).status).toBe(200);
});

test("device code: approved, denied, collected and expired ones wait no more, but asking itself has a limit", async () => {
  const own = unwrap(openDb(":memory:"));
  unwrap(createUser(own, { name: "elias", role: "owner", passwordHash: await hashPassword("correct horse") }));
  const srv = Bun.serve({ port: 0, routes: oauth({ db: own, config, key, cliSecret: secret }).routes });
  freshServers.push(srv);
  const send = (path: string, init: RequestInit) =>
    fetch(`http://localhost:${srv.port}${path}`, { method: "POST", ...init });
  const page = (path: string, body: unknown, cookies = "") =>
    send(path, { body: JSON.stringify(body), headers: { "sec-fetch-site": "same-origin", cookie: cookies } });
  const login = await page("/oauth/login", { name: "elias", password: "correct horse" });
  const session = login.headers.get("set-cookie")?.split(";")[0];
  const ask = async () => {
    const res = await send("/oauth/device_authorization", { body: new URLSearchParams({ client_id: "skoop-tv" }) });
    const body: { user_code: string; device_code: string } = await res.json();
    return { status: res.status, wait: retryAfter(res), ...body };
  };
  const decide = async (code: string, approve: boolean) =>
    expect((await page("/oauth/device", { code, approve }, session)).status).toBe(204);
  const first = [];
  for (let i = 0; i < 5; i++) first.push(await ask());
  expect((await ask()).status).toBe(429);

  // Each that is decided makes room for exactly one.
  const [approved, denied, collected, expired] = first;
  if (!approved || !denied || !collected || !expired) return expect.unreachable();
  await decide(approved.user_code, true);
  expect([(await ask()).status, (await ask()).status]).toEqual([200, 429]);
  await decide(denied.user_code, false);
  expect([(await ask()).status, (await ask()).status]).toEqual([200, 429]);
  await decide(collected.user_code, true);
  const body = new URLSearchParams({
    client_id: "skoop-tv",
    grant_type: DEVICE_GRANT,
    device_code: collected.device_code,
  });
  expect((await send("/oauth/token", { body })).status).toBe(200);
  expect([(await ask()).status, (await ask()).status]).toEqual([200, 429]);
  own.$client.run("UPDATE oauth_device_codes SET expires_at = 1 WHERE user_code = ?", [
    expired.user_code.replace("-", ""),
  ]);
  const next = await ask();
  expect([next.status, (await ask()).status]).toEqual([200, 429]);

  // Whoever denies every one is not asked without end.
  const more: number[] = [];
  for (let last = next; last.status === 200 && more.length < 50;) {
    await decide(last.user_code, false);
    last = await ask();
    more.push(last.status);
  }
  expect(first.length + 4 + more.filter((s) => s === 200).length).toBe(20);
  const stopped = await ask();
  expect([stopped.status, stopped.wait > 0 && stopped.wait <= 600]).toEqual([429, true]);
});

// ---- third-party clients: CIMD, consent, resource-bound tokens ---------------

// The client's metadata documents, reached the way every provider is under
// test: https://client.example/x → $SKOOP_E2E_UPSTREAM/client.example/x.
const fetched: string[] = [];
const documents: Record<string, Record<string, unknown>> = {
  "/client.example/mcp.json": {
    client_id: "https://client.example/mcp.json",
    client_name: "Example MCP",
    redirect_uris: ["http://127.0.0.1/callback", "https://client.example/cb"],
    grant_types: ["authorization_code", "refresh_token"],
    token_endpoint_auth_method: "none",
  },
  "/client.example/liar.json": {
    client_id: "https://client.example/mcp.json",
    redirect_uris: ["http://127.0.0.1/callback"],
  },
  "/client.example/one.json": {
    client_id: "https://client.example/one.json",
    client_name: "One Redirect",
    redirect_uris: ["https://client.example/only"],
  },
};
const docs = Bun.serve({
  port: 0,
  fetch: (req) => {
    const path = new URL(req.url).pathname;
    fetched.push(path);
    const doc = documents[path];
    return doc ? Response.json(doc) : new Response("not found", { status: 404 });
  },
});
process.env.SKOOP_E2E_UPSTREAM = `http://127.0.0.1:${docs.port}`;
const probe = (resource: "api" | "mcp") => async (req: Request) => {
  const a = await o.authenticate(req, resource);
  return a instanceof Response ? a : Response.json({ ...a.caller, scopes: a.scopes });
};
const third = Bun.serve({
  port: 0,
  routes: { ...o.routes, "/api/probe": probe("api"), "/mcp": { POST: probe("mcp") } },
});
const at = `http://localhost:${third.port}`;
afterAll(async () => {
  await third.stop(true);
  await docs.stop(true);
  delete process.env.SKOOP_E2E_UPSTREAM;
});

const CIMD = "https://client.example/mcp.json";
const MCP = `${at}/mcp`;
const API = `${at}/api`;
const loopback = "http://127.0.0.1:43123/callback";
const cimdQuery = (
  ask: { client?: string; redirect?: string; scope?: string; resource?: string[]; pkce?: Record<string, string> } = {},
) => {
  const q = new URLSearchParams({
    response_type: "code",
    client_id: ask.client ?? CIMD,
    redirect_uri: ask.redirect ?? loopback,
    scope: ask.scope ?? "library:read downloads:write torrents",
    state: "s1",
    ...(ask.pkce ?? { code_challenge: challenge, code_challenge_method: "S256" }),
  });
  for (const r of ask.resource ?? [MCP]) q.append("resource", r);
  return q.toString();
};
const sameSite = { "sec-fetch-site": "same-origin" };
const signIn = async (name: string, role: "viewer" | "manager") => {
  unwrap(createUser(db, { name, role, passwordHash: await hashPassword("correct horse") }));
  const res = await fetch(`${at}/oauth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", ...sameSite },
    body: JSON.stringify({ name, password: "correct horse" }),
  });
  return res.headers.get("set-cookie")?.split(";")[0] ?? "";
};
// Approving ticks every scope unless `scopes` says otherwise; the server keeps what was asked for.
const decide = (
  session: string,
  request: string,
  approve: boolean,
  headers: Record<string, string> = sameSite,
  scopes: readonly string[] = SCOPES,
) =>
  fetch(`${at}/oauth/consent`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: session, ...headers },
    body: JSON.stringify(approve ? { request, approve, scopes } : { request, approve }),
  });
const tokenAt = (fields: Record<string, string>, resources: string[] = []) => {
  const body = new URLSearchParams(fields);
  for (const r of resources) body.append("resource", r);
  return fetch(`${at}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
};
const claims = (jwt: string): Record<string, unknown> =>
  JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString());
// Approves `query` for `session` and redeems the code: the tokens, or the failed response.
const grantFor = async (session: string, query: string, resources: string[] = [MCP]) => {
  const approved = await decide(session, query, true);
  const { redirect }: { redirect: string } = await approved.json();
  const back = new URL(redirect);
  return tokenAt(
    {
      grant_type: "authorization_code",
      client_id: CIMD,
      code: back.searchParams.get("code") ?? "",
      redirect_uri: back.origin + back.pathname,
      code_verifier: verifier,
    },
    resources,
  );
};
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });
const sessions: { manager?: string; viewer?: string } = {};
const manager = () => sessions.manager ?? "";

test("third-party client: login, consent, then a code and a token for /mcp that refresh keeps", async () => {
  const query = cimdQuery();
  const start = await fetch(`${at}/oauth/authorize?${query}`, { redirect: "manual" });
  expect(start.status).toBe(302);
  const login = new URL(start.headers.get("location") ?? "", at);
  expect(login.pathname).toBe("/login");
  // Nobody is signed in yet, so nothing was fetched on a stranger's say-so.
  expect(fetched).toEqual([]);

  sessions.manager = await signIn("mia", "manager");
  const back = await fetch(`${at}${login.searchParams.get("return")}`, {
    redirect: "manual",
    headers: { cookie: manager() },
  });
  expect(back.status).toBe(302);
  expect(back.headers.get("location")).toBe(`${at}/consent?${query}`);

  const view = await fetch(`${at}/oauth/consent?${query}`, { headers: { cookie: manager() } });
  expect(await view.json()).toEqual({
    name: "Example MCP",
    verified: true,
    clientHost: "client.example",
    redirectHost: "127.0.0.1:43123",
    loopback: true,
    scopes: ["library:read", "downloads:write"],
    groups: [
      { name: "library", scopes: ["library:read"] },
      { name: "downloads", scopes: ["downloads:write"] },
    ],
    resources: ["mcp"],
  });
  expect((await fetch(`${at}/oauth/consent?${query}`)).status).toBe(401);
  expect((await decide(manager(), query, true, { "sec-fetch-site": "cross-site" })).status).toBe(403);

  const approved = await decide(manager(), query, true);
  expect(approved.status).toBe(200);
  const { redirect }: { redirect: string } = await approved.json();
  const landing = new URL(redirect);
  expect(landing.origin + landing.pathname).toBe(loopback);
  expect(landing.searchParams.get("state")).toBe("s1");
  expect(landing.searchParams.get("iss")).toBe(at);
  const issued = await tokenAt(
    {
      grant_type: "authorization_code",
      client_id: CIMD,
      code: landing.searchParams.get("code") ?? "",
      redirect_uri: loopback,
      code_verifier: verifier,
    },
    [MCP],
  );
  expect(issued.status).toBe(200);
  const tokens: Tokens = await issued.json();
  expect(claims(tokens.access_token)).toMatchObject({ aud: [MCP], cid: CIMD, iss: at });
  expect(tokens.scope.split(" ").toSorted()).toEqual(["downloads:write", "library:read"]);
  expect(await (await fetch(MCP, { method: "POST", headers: bearer(tokens.access_token) })).json()).toEqual({
    userId: expect.any(Number),
    origin: at,
    client: CIMD,
    scopes: ["library:read", "downloads:write"],
  });
  // Fetched once, then held.
  expect(fetched).toEqual(["/client.example/mcp.json"]);

  const refreshed = await tokenAt({
    grant_type: "refresh_token",
    client_id: CIMD,
    refresh_token: tokens.refresh_token,
  });
  expect(refreshed.status).toBe(200);
  const next: Tokens = await refreshed.json();
  expect(claims(next.access_token).aud).toEqual([MCP]);
  const widened = await tokenAt({ grant_type: "refresh_token", client_id: CIMD, refresh_token: next.refresh_token }, [
    API,
  ]);
  expect(widened.status).toBe(400);
  expect((await widened.json()).error).toBe("invalid_target");
});

test("a viewer approving downloads:write gets a token without it", async () => {
  sessions.viewer = await signIn("vic", "viewer");
  const query = cimdQuery();
  const view: { scopes: string[] } = await (
    await fetch(`${at}/oauth/consent?${query}`, { headers: { cookie: sessions.viewer } })
  ).json();
  expect(view.scopes).toEqual(["library:read"]);
  const tokens: Tokens = await (await grantFor(sessions.viewer, query)).json();
  expect(tokens.scope).toBe("library:read");
});

test("consent grants only the scopes ticked, and of those only what was asked for and the role allows", async () => {
  const query = cimdQuery({ scope: "library:read downloads:write torrents" });
  const res = await decide(manager(), query, true, sameSite, ["downloads:write", "settings:write", "torrents"]);
  const { redirect }: { redirect: string } = await res.json();
  const back = new URL(redirect);
  const tokens: Tokens = await (
    await tokenAt(
      {
        grant_type: "authorization_code",
        client_id: CIMD,
        code: back.searchParams.get("code") ?? "",
        redirect_uri: loopback,
        code_verifier: verifier,
      },
      [MCP],
    )
  ).json();
  expect(tokens.scope).toBe("downloads:write");
  expect(claims(tokens.access_token).scope).toBe("downloads:write");
  const unnamed = await fetch(`${at}/oauth/consent`, {
    method: "POST",
    headers: { "content-type": "application/json", cookie: manager(), ...sameSite },
    body: JSON.stringify({ request: query, approve: true }),
  });
  expect(unnamed.status).toBe(400);
});

test("every scope a person can grant is in exactly one consent group", () => {
  const grouped: string[] = SCOPE_GROUPS.flatMap((g) => g.scopes);
  expect(grouped.toSorted()).toEqual(CIMD_SCOPES.toSorted());
});

test("refused: a document that is not its URL's, an unlisted redirect_uri, a client_id that is not https", async () => {
  const refused = async (query: string, error: string, says: string) => {
    const res = await fetch(`${at}/oauth/authorize?${query}`, { redirect: "manual", headers: { cookie: manager() } });
    expect(res.status).toBeGreaterThanOrEqual(400);
    const body: { error: string; error_description: string } = await res.json();
    expect(body.error).toBe(error);
    expect(body.error_description).toContain(says);
  };
  await refused(cimdQuery({ client: "https://client.example/liar.json" }), "invalid_client", "client_id");
  await refused(cimdQuery({ redirect: "https://evil.example/cb" }), "invalid_client", "redirect_uri");
  await refused(cimdQuery({ redirect: "http://localhost:43123/callback" }), "invalid_client", "redirect_uri");
  await refused(cimdQuery({ client: "http://client.example/mcp.json" }), "invalid_client", "https");
  // A loopback redirect matches on any port.
  const anyPort = cimdQuery({ redirect: "http://127.0.0.1:9/callback" });
  expect((await fetch(`${at}/oauth/consent?${anyPort}`, { headers: { cookie: manager() } })).status).toBe(200);
});

test("refused: no PKCE, plain PKCE even on a plain-HTTP origin, no resource or one elsewhere", async () => {
  const status = async (query: string, headers: Record<string, string> = {}) => {
    const res = await fetch(`${at}/oauth/consent?${query}`, { headers: { cookie: manager(), ...headers } });
    const body: { error?: string } = await res.json();
    return { status: res.status, error: body.error };
  };
  expect(await status(cimdQuery({ pkce: {} }))).toEqual({ status: 400, error: "invalid_request" });
  const plain = { code_challenge: verifier, code_challenge_method: "plain" };
  const lan = { host: "192.168.1.7:5700" };
  const onLan = cimdQuery({ pkce: plain, resource: ["http://192.168.1.7:5700/mcp"] });
  expect(await status(onLan, lan)).toEqual({ status: 400, error: "invalid_request" });
  expect((await status(cimdQuery({ resource: ["http://192.168.1.7:5700/mcp"] }), lan)).status).toBe(200);
  expect(await status(cimdQuery({ resource: [] }))).toEqual({ status: 400, error: "invalid_target" });
  expect(await status(cimdQuery({ resource: ["https://elsewhere.example/mcp"] }))).toEqual({
    status: 400,
    error: "invalid_target",
  });
  expect(await status(cimdQuery({ resource: [MCP, `${at}/mcp/`] }))).toEqual({ status: 400, error: "invalid_target" });
  expect((await status(cimdQuery({ resource: [MCP.replace("localhost", "LOCALHOST")] }))).status).toBe(200);
});

test("no redirect_uri: refused at every step, even when the client registers exactly one", async () => {
  const query = new URLSearchParams(cimdQuery({ client: "https://client.example/one.json" }));
  query.delete("redirect_uri");
  const refused = async (res: Response) => {
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid_request", error_description: "redirect_uri is required" });
  };
  await refused(await fetch(`${at}/oauth/authorize?${query}`, { redirect: "manual", headers: { cookie: manager() } }));
  await refused(await fetch(`${at}/oauth/consent?${query}`, { headers: { cookie: manager() } }));
  await refused(await decide(manager(), query.toString(), true));
  await refused(await decide(manager(), query.toString(), false));
});

test("deny at consent: back to the client with access_denied and no code", async () => {
  const res = await decide(manager(), cimdQuery(), false);
  const { redirect }: { redirect: string } = await res.json();
  const back = new URL(redirect);
  expect(back.origin + back.pathname).toBe(loopback);
  expect(Object.fromEntries(back.searchParams)).toEqual({ error: "access_denied", state: "s1", iss: at });
});

test("authenticate: api takes first-party and both-resource tokens, never an /mcp-only one; mcp only its own", async () => {
  const web = await fetch(
    `${at}/oauth/authorize?${new URLSearchParams({
      response_type: "code",
      client_id: "skoop-web",
      redirect_uri: `${at}/callback`,
      scope: "library:read media:read",
      state: "w",
      code_challenge: challenge,
      code_challenge_method: "S256",
      resource: MCP,
      audience: MCP,
    })}`,
    { redirect: "manual", headers: { cookie: manager() } },
  );
  const webBack = new URL(web.headers.get("location") ?? "");
  expect(webBack.searchParams.get("iss")).toBe(at);
  const first: Tokens = await (
    await tokenAt({
      grant_type: "authorization_code",
      client_id: "skoop-web",
      code: webBack.searchParams.get("code") ?? "",
      redirect_uri: `${at}/callback`,
      code_verifier: verifier,
      aud: MCP,
      audience: MCP,
      resource: MCP,
    })
  ).json();
  // A first-party token has no audience, whatever the request asked for.
  expect(claims(first.access_token).aud).toBeUndefined();
  expect((await fetch(`${at}/api/probe`, { headers: bearer(first.access_token) })).status).toBe(200);
  const refusedMcp = await fetch(MCP, { method: "POST", headers: bearer(first.access_token) });
  expect(refusedMcp.status).toBe(401);
  expect(refusedMcp.headers.get("www-authenticate")).toContain(
    `resource_metadata="${at}/.well-known/oauth-protected-resource/mcp"`,
  );
  expect(refusedMcp.headers.get("www-authenticate")).toContain('scope="library:read');
  const anonymous = await fetch(MCP, { method: "POST" });
  expect(anonymous.status).toBe(401);
  expect(anonymous.headers.get("www-authenticate")).toContain("resource_metadata=");

  const scope = "library:read media:read";
  const both: Tokens = await (await grantFor(manager(), cimdQuery({ scope, resource: [MCP, API] }), [])).json();
  expect(claims(both.access_token).aud).toEqual([MCP, API]);
  expect((await fetch(`${at}/api/probe`, { headers: bearer(both.access_token) })).status).toBe(200);
  expect((await fetch(MCP, { method: "POST", headers: bearer(both.access_token) })).status).toBe(200);

  const mcpOnly: Tokens = await (await grantFor(manager(), cimdQuery({ scope }))).json();
  const refusedApi = await fetch(`${at}/api/probe`, { headers: bearer(mcpOnly.access_token) });
  expect(refusedApi.status).toBe(401);
  expect(refusedApi.headers.get("www-authenticate")).not.toContain("resource_metadata");
  // Nor can it be traded for a media token the API would take.
  const swap = await tokenAt({
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    client_id: "skoop-web",
    subject_token: mcpOnly.access_token,
    subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
    scope: "media:read",
  });
  expect(swap.status).toBe(400);
  // A code for both resources can still be redeemed for one of them.
  const narrowed: Tokens = await (await grantFor(manager(), cimdQuery({ scope, resource: [MCP, API] }), [API])).json();
  expect(claims(narrowed.access_token).aud).toEqual([API]);
});

test("a repeated parameter is refused: a first-party client_id cannot carry a third-party client past consent", async () => {
  // Someone opened the client's authorize URL once, so its document is cached.
  await fetch(`${at}/oauth/authorize?${cimdQuery()}`, { headers: { cookie: manager() }, redirect: "manual" });
  const smuggled = `client_id=${CLIENTS.web.id}&${cimdQuery()}`;
  const res = await fetch(`${at}/oauth/authorize?${smuggled}`, { headers: { cookie: manager() }, redirect: "manual" });
  expect(res.status).toBe(400);
  expect(res.headers.get("location")).toBeNull();
  expect((await decide(manager(), `?${smuggled}`, true)).status).toBe(400);
});

test("the token endpoint takes a form only, so a JSON array client_id cannot skip the audience", async () => {
  const query = cimdQuery();
  const approved = await decide(manager(), query, true);
  const { redirect }: { redirect: string } = await approved.json();
  const back = new URL(redirect);
  const asJson = await fetch(`${at}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      client_id: [CIMD],
      code: back.searchParams.get("code"),
      redirect_uri: back.origin + back.pathname,
      code_verifier: verifier,
    }),
  });
  expect(asJson.status).toBe(400);
  const twice = new URLSearchParams({ grant_type: "authorization_code", client_id: CLIENTS.web.id });
  twice.append("client_id", CIMD);
  const repeated = await fetch(`${at}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: twice,
  });
  expect(repeated.status).toBe(400);
});

test("resource=<origin>: consent says both, and the token is good on /mcp and /api", async () => {
  const scope = "library:read";
  const query = cimdQuery({ scope, resource: [`${at}/`] });
  const view: { resources: string[] } = await (
    await fetch(`${at}/oauth/consent?${query}`, { headers: { cookie: manager() } })
  ).json();
  expect(view.resources).toEqual(["mcp", "api"]);
  const whole: Tokens = await (await grantFor(manager(), query, [])).json();
  expect(claims(whole.access_token).aud).toEqual([at]);
  expect((await fetch(`${at}/api/probe`, { headers: bearer(whole.access_token) })).status).toBe(200);
  expect((await fetch(MCP, { method: "POST", headers: bearer(whole.access_token) })).status).toBe(200);
  // Asked at the token endpoint by its origin, or narrowed to one resource under it.
  expect(claims((await (await grantFor(manager(), query, [at])).json()).access_token).aud).toEqual([at]);
  const narrowed: Tokens = await (await grantFor(manager(), query, [MCP])).json();
  expect(claims(narrowed.access_token).aud).toEqual([MCP]);
  expect((await fetch(`${at}/api/probe`, { headers: bearer(narrowed.access_token) })).status).toBe(401);
  // An origin that is not this server's is still another server.
  expect((await grantFor(manager(), query, ["http://localhost:1/"])).status).toBe(400);
});

test("the token and revoke endpoints fetch no document for a client nobody authorized", async () => {
  const before = fetched.length;
  const stranger = "https://client.example/never.json";
  const res = await tokenAt({
    grant_type: "authorization_code",
    client_id: stranger,
    code: "x",
    code_verifier: verifier,
  });
  expect((await res.json()).error).toBe("invalid_grant");
  const revoke = await fetch(`${at}/oauth/revoke`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: stranger, token: "x" }),
  });
  expect(revoke.status).toBe(401);
  expect(fetched.length).toBe(before);
});

test("CORS: token, revoke, jwks and discovery answer any origin, never with credentials", async () => {
  const preflight = await fetch(`${at}/oauth/token`, {
    method: "OPTIONS",
    headers: {
      origin: "https://client.example",
      "access-control-request-method": "POST",
      "access-control-request-headers": "content-type",
    },
  });
  expect(preflight.status).toBe(204);
  expect(Object.fromEntries(preflight.headers)).toMatchObject({
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers":
      "authorization, content-type, accept, mcp-protocol-version, mcp-session-id, last-event-id",
    "access-control-max-age": "86400",
  });
  const cross = { origin: "https://client.example", "sec-fetch-site": "cross-site" };
  const answers = [
    preflight,
    await tokenAt({ grant_type: "refresh_token", client_id: CIMD, refresh_token: "x" }),
    await fetch(`${at}/oauth/revoke`, { method: "POST", headers: cross }),
    await fetch(`${at}/oauth/jwks`, { headers: cross }),
    await fetch(`${at}/.well-known/oauth-authorization-server`, { headers: cross }),
    await fetch(`${at}/.well-known/openid-configuration`, { headers: cross }),
  ];
  for (const res of answers) {
    expect(res.headers.get("access-control-allow-origin"), res.url).toBe("*");
    expect(res.headers.has("access-control-allow-credentials"), res.url).toBe(false);
  }
  expect((await fetch(`${at}/oauth/jwks`, { method: "OPTIONS" })).headers.get("access-control-allow-methods")).toBe(
    "GET, OPTIONS",
  );
});

test("discovery: client ID metadata documents, iss, and every grantable scope", async () => {
  for (const path of ["/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"]) {
    const meta = await (await fetch(`${at}${path}`)).json();
    expect(meta).toMatchObject({
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      code_challenge_methods_supported: ["S256"],
    });
    expect(meta.scopes_supported.toSorted()).toEqual(["openid", "profile", ...SCOPES].toSorted());
  }
});

test("the web app is approved without asking only at its own /callback, not at another loopback port", async () => {
  const q = (redirect: string) =>
    new URLSearchParams({
      response_type: "code",
      client_id: CLIENTS.web.id,
      redirect_uri: redirect,
      scope: "library:read users:write",
      state: "s",
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
  const own = await fetch(`${at}/oauth/authorize?${q(`${at}/callback`)}`, {
    headers: { cookie: manager() },
    redirect: "manual",
  });
  expect(new URL(own.headers.get("location") ?? "").origin).toBe(at);
  for (const elsewhere of ["http://localhost:1/callback", "http://127.0.0.1:43999/callback"]) {
    const res = await fetch(`${at}/oauth/authorize?${q(elsewhere)}`, {
      headers: { cookie: manager() },
      redirect: "manual",
    });
    expect([400, 401], elsewhere).toContain(res.status);
    expect(res.headers.get("location"), elsewhere).toBeNull();
  }
});

test("a third-party token cannot be exchanged for a media token, even one for the whole origin", async () => {
  const query = cimdQuery({ scope: "library:read media:read", resource: [`${at}/`] });
  const whole: Tokens = await (await grantFor(manager(), query, [])).json();
  expect(claims(whole.access_token).aud).toEqual([at]);
  const exchanged = await tokenAt({
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    client_id: CLIENTS.web.id,
    subject_token: whole.access_token,
    subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
    scope: "media:read",
  });
  expect(exchanged.status).toBe(400);
});

const register = (body: unknown, headers: Record<string, string> = {}) =>
  fetch(`${at}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
const NOD = "http://127.0.0.1:53682/callback";

test("a registered client: no secret, consent says unverified, then a code, a token for /mcp and a refresh", async () => {
  const res = await register({
    client_name: "  Nod  ",
    redirect_uris: [NOD],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code"],
    scope: "torrents",
  });
  expect(res.status).toBe(201);
  expect(res.headers.get("access-control-allow-origin")).toBe("*");
  const registered: Record<string, unknown> = await res.json();
  expect(registered).toEqual({
    client_id: expect.stringMatching(/^dcr_[\w-]{22}$/),
    client_id_issued_at: expect.any(Number),
    redirect_uris: [NOD],
    token_endpoint_auth_method: "none",
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    client_name: "Nod",
  });
  const client = String(registered.client_id);
  const before = fetched.length;

  const query = cimdQuery({ client, redirect: NOD });
  const start = await fetch(`${at}/oauth/authorize?${query}`, { redirect: "manual", headers: { cookie: manager() } });
  expect(start.headers.get("location")).toBe(`${at}/consent?${query}`);
  const view = await (await fetch(`${at}/oauth/consent?${query}`, { headers: { cookie: manager() } })).json();
  expect(view).toMatchObject({
    name: "Nod",
    verified: false,
    clientHost: "",
    redirectHost: "127.0.0.1:53682",
    loopback: true,
    scopes: ["library:read", "downloads:write"],
  });

  const approved = await decide(manager(), query, true);
  const back = new URL((await approved.json()).redirect);
  expect(back.origin + back.pathname).toBe(NOD);
  const issued = await tokenAt(
    {
      grant_type: "authorization_code",
      client_id: client,
      code: back.searchParams.get("code") ?? "",
      redirect_uri: NOD,
      code_verifier: verifier,
    },
    [MCP],
  );
  expect(issued.status).toBe(200);
  const tokens: Tokens = await issued.json();
  expect(claims(tokens.access_token)).toMatchObject({ aud: [MCP], cid: client, iss: at });
  expect((await fetch(MCP, { method: "POST", headers: bearer(tokens.access_token) })).status).toBe(200);
  expect((await fetch(`${at}/api/probe`, { headers: bearer(tokens.access_token) })).status).toBe(401);

  const refreshed = await tokenAt({
    grant_type: "refresh_token",
    client_id: client,
    refresh_token: tokens.refresh_token,
  });
  expect(refreshed.status).toBe(200);
  expect(claims((await refreshed.json()).access_token)).toMatchObject({ aud: [MCP], cid: client });
  // A secret it was never given is refused like any public client's.
  const authenticated = await tokenAt({
    grant_type: "refresh_token",
    client_id: client,
    client_secret: "guess",
    refresh_token: tokens.refresh_token,
  });
  expect(authenticated.status).toBe(401);
  expect(fetched.length).toBe(before);

  const mia = unwrap(getUserByName(db, "mia"));
  const app = unwrap(listAppGrants(db, mia?.id ?? 0)).find((g) => g.clientId === client);
  expect(app?.registered).toEqual({ name: "Nod" });
});

test("registration refused: an http redirect off loopback, a fragment, a body that is not metadata", async () => {
  const refused = async (body: unknown, error: string, says: string) => {
    const res = await register(body);
    expect(res.status).toBe(400);
    const answer: { error: string; error_description: string } = await res.json();
    expect(answer.error).toBe(error);
    expect(answer.error_description).toContain(says);
  };
  await refused({ redirect_uris: ["http://client.example/cb"] }, "invalid_redirect_uri", "redirect_uris");
  await refused({ redirect_uris: ["https://client.example/cb#x"] }, "invalid_redirect_uri", "fragment");
  await refused({ redirect_uris: [] }, "invalid_redirect_uri", "at least one");
  await refused(
    { redirect_uris: [NOD], grant_types: ["client_credentials"] },
    "invalid_client_metadata",
    "grant_types",
  );
  await refused("redirect_uris", "invalid_client_metadata", "JSON object");
});

test("registration answers a secret-based or link-carrying ask with a public client and only https links", async () => {
  const res = await register({
    redirect_uris: [NOD],
    token_endpoint_auth_method: "client_secret_basic",
    client_uri: "http://nod.local",
    logo_uri: "https://nod.example/logo.png",
  });
  expect(res.status).toBe(201);
  const answer: Record<string, unknown> = await res.json();
  expect(answer).toMatchObject({ token_endpoint_auth_method: "none", logo_uri: "https://nod.example/logo.png" });
  expect(answer.client_uri).toBeUndefined();
  expect(answer.client_secret).toBeUndefined();
});

test("an unknown dcr_ client_id is invalid_client at authorize", async () => {
  const res = await fetch(`${at}/oauth/authorize?${cimdQuery({ client: "dcr_nobodyregisteredthis", redirect: NOD })}`, {
    redirect: "manual",
    headers: { cookie: manager() },
  });
  expect(res.status).toBe(401);
  expect((await res.json()).error).toBe("invalid_client");
  const token = await tokenAt({
    grant_type: "refresh_token",
    client_id: "dcr_nobodyregisteredthis",
    refresh_token: "x",
  });
  expect((await token.json()).error).toBe("invalid_grant");
});

test("registration: ten an hour per address, then 429 with Retry-After", async () => {
  const send = serveFresh();
  const body = { redirect_uris: [NOD] };
  for (let i = 0; i < 10; i++) expect((await send("/oauth/register", body, "203.0.113.7")).status).toBe(201);
  const over = await send("/oauth/register", body, "203.0.113.7");
  expect(over.status).toBe(429);
  expect(retryAfter(over)).toBeGreaterThan(3500);
  expect((await send("/oauth/register", body, "203.0.113.8")).status).toBe(201);
});

test("discovery advertises the registration endpoint", async () => {
  for (const path of ["/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"]) {
    const meta = await (await fetch(`${at}${path}`)).json();
    expect(meta.registration_endpoint).toBe(`${at}/oauth/register`);
  }
});

test("a form of many fields is refused at once: nobody without a sign-in can hold the daemon up", async () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => `${i}=`).join("&");
  const headers = { "content-type": "application/x-www-form-urlencoded" };
  for (const path of ["/oauth/token", "/oauth/revoke", "/oauth/device_authorization"]) {
    const started = performance.now();
    const big = await fetch(`${origin}${path}`, { method: "POST", headers, body: many(40_000) });
    expect(big.status).toBe(400);
    expect(await big.json()).toMatchObject({ error: "invalid_request" });
    const twice = await fetch(`${origin}${path}`, { method: "POST", headers, body: `${many(8_000)}&7=` });
    expect(await twice.json()).toMatchObject({ error_description: "7 given more than once" });
    expect(performance.now() - started).toBeLessThan(500);
  }
});
