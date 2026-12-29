import { secret } from "./auth";
import { digest } from "./db/auth";

// An OpenID provider for tests: discovery, a page to pick a person on, codes,
// tokens, keys and UserInfo. It checks its client as a strict provider would,
// and `twist` makes it break any rule. Mounted under its issuer's path, so it
// can share a server with other fakes.

type Claims = Record<string, unknown>;
export type Person = { sub: string } & Claims;
type Endpoint = "discovery" | "authorize" | "approve" | "token" | "jwks" | "userinfo" | "sessions" | "logout";
export type Twist = {
  // Each is handed what the provider would have sent and returns what it sends instead.
  metadata?: (m: Claims) => Claims;
  answer?: (q: URLSearchParams) => URLSearchParams;
  header?: (h: Claims) => Claims;
  claims?: (c: Claims) => Claims;
  idToken?: (jwt: string) => string | undefined;
  tokens?: (body: Claims) => Claims;
  userinfo?: (c: Claims) => Claims;
  // UserInfo as a JWT, signed with this key.
  userinfoKey?: "published" | "stranger";
  // The ID token's key: `stranger` claims the published key's id.
  key?: "stranger";
  // Answers an endpoint in the provider's place.
  respond?: (endpoint: Endpoint, req: Request) => Response | undefined;
};
// How a logout token differs from the one the provider would send.
export type LogoutTwist = Pick<Twist, "header" | "claims" | "key"> & { token?: (jwt: string) => string };
const LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";
type Key = { alg: "RS256" | "ES256"; kid: string; pair: CryptoKeyPair };
type Grant = { person: Person; sid: string; query: URLSearchParams; used: boolean };
export type SeenRequest = { endpoint: Endpoint; method: string; url: URL; headers: Headers; body: URLSearchParams };

const ALGORITHMS = {
  RS256: {
    name: "RSASSA-PKCS1-v1_5",
    hash: "SHA-256",
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
  },
  ES256: { name: "ECDSA", hash: "SHA-256", namedCurve: "P-256" },
} as const;
const newKey = async (alg: Key["alg"]): Promise<Key> => ({
  alg,
  kid: secret(8),
  pair: await crypto.subtle.generateKey(ALGORITHMS[alg], true, ["sign", "verify"]),
});
// Shared by every fake in the process: an RSA key takes a while to make.
const rsa: { published?: Promise<Key>; stranger?: Promise<Key> } = {};
const published = () => (rsa.published ??= newKey("RS256"));
const stranger = () => (rsa.stranger ??= newKey("RS256"));
const encode = (x: unknown) => Buffer.from(JSON.stringify(x)).toString("base64url");
const signed = async (key: Key, header: Claims, claims: Claims) => {
  const input = `${encode(header)}.${encode(claims)}`;
  const signature = await crypto.subtle.sign(ALGORITHMS[key.alg], key.pair.privateKey, Buffer.from(input));
  return `${input}.${Buffer.from(signature).toString("base64url")}`;
};
const formDecoded = (s: string) => decodeURIComponent(s.replaceAll("+", " "));
// `as` of the button that declines.
const NOBODY = "nobody";
const nameOf = (p: Person) => (typeof p.preferred_username === "string" ? p.preferred_username : p.sub);
const escaped = (s: string) => Bun.escapeHTML(s);

export const fakeOidc = (o: { issuer: string; clientId?: string; clientSecret?: string; people?: Person[] }) => {
  const { issuer, clientId = "skoop", clientSecret = "fake secret: 50%+1", people = [] } = o;
  const base = new URL(issuer).pathname.replace(/\/$/, "");
  const at = (path: string) => `${issuer.replace(/\/$/, "")}/${path}`;
  const state: { twist: Twist; key?: Promise<Key>; hold?: (e: Endpoint) => Promise<unknown> | undefined } = {
    twist: {},
  };
  const keyFor = async (which?: "published" | "stranger"): Promise<Key> => {
    const own = await (state.key ?? published());
    return which === "stranger" ? { ...(await stranger()), kid: own.kid } : own;
  };
  // Who is signed in where, by `sid`.
  const sessions = new Map<string, Grant>();
  const codes = new Map<string, Grant>();
  const tokens = new Map<string, Grant>();
  const requests: SeenRequest[] = [];
  // Everything it handed out that no log may hold.
  const secrets: string[] = [];
  const minted = () => {
    const value = secret();
    secrets.push(value);
    return value;
  };

  const metadata = () => ({
    issuer,
    authorization_endpoint: at("authorize"),
    token_endpoint: at("token"),
    userinfo_endpoint: at("userinfo"),
    jwks_uri: at("jwks"),
    response_types_supported: ["code"],
    subject_types_supported: ["public"],
    id_token_signing_alg_values_supported: ["RS256"],
    userinfo_signing_alg_values_supported: ["RS256"],
    token_endpoint_auth_methods_supported: ["client_secret_basic", "client_secret_post"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
  });

  const refusal = (error: string, status = 400) => Response.json({ error }, { status });
  const isClient = (req: Request, body: URLSearchParams) => {
    const basic = /^Basic (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
    const posted = body.get("client_secret");
    if ((basic === undefined) === (posted === null)) return false;
    const [id, pass] =
      basic === undefined
        ? [body.get("client_id"), posted]
        : Buffer.from(basic, "base64").toString().split(":").map(formDecoded);
    return id === clientId && pass === clientSecret;
  };

  const token = async (req: Request, body: URLSearchParams): Promise<Response> => {
    if (req.method !== "POST") return refusal("invalid_request", 405);
    if (!isClient(req, body))
      return Response.json(
        { error: "invalid_client" },
        { status: 401, headers: { "WWW-Authenticate": 'Basic realm="fake"' } },
      );
    const grant = codes.get(body.get("code") ?? "");
    const challenge = digest(body.get("code_verifier") ?? "");
    if (
      body.get("grant_type") !== "authorization_code" ||
      !grant ||
      grant.used ||
      grant.query.get("redirect_uri") !== body.get("redirect_uri") ||
      grant.query.get("code_challenge") !== challenge
    )
      return refusal("invalid_grant");
    codes.set(body.get("code") ?? "", { ...grant, used: true });
    const { twist } = state;
    const key = await keyFor(twist.key);
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: issuer,
      aud: clientId,
      iat: now,
      exp: now + 300,
      auth_time: now,
      nonce: grant.query.get("nonce"),
      sid: grant.sid,
      ...grant.person,
    };
    const header = { alg: key.alg, kid: key.kid, typ: "JWT" };
    const jwt = await signed(key, twist.header?.(header) ?? header, twist.claims?.(claims) ?? claims);
    const idToken = twist.idToken ? twist.idToken(jwt) : jwt;
    const access = minted();
    tokens.set(access, grant);
    sessions.set(grant.sid, grant);
    if (idToken) secrets.push(idToken);
    const answer = {
      access_token: access,
      token_type: "Bearer",
      expires_in: 300,
      ...(idToken === undefined ? {} : { id_token: idToken }),
    };
    return Response.json(twist.tokens?.(answer) ?? answer);
  };

  const userinfo = async (req: Request): Promise<Response> => {
    const grant = tokens.get(/^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1] ?? "");
    if (!grant) return refusal("invalid_token", 401);
    const { twist } = state;
    const claims = twist.userinfo?.({ ...grant.person }) ?? grant.person;
    if (!twist.userinfoKey) return Response.json(claims);
    const key = await keyFor(twist.userinfoKey);
    const jwt = await signed(key, { alg: key.alg, kid: key.kid }, { iss: issuer, aud: clientId, ...claims });
    return new Response(jwt, { headers: { "content-type": "application/jwt" } });
  };

  const jwks = async () => {
    const { alg, kid, pair } = await keyFor();
    const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
    return Response.json({ keys: [{ ...jwk, alg, kid, use: "sig" }] });
  };

  // The person clicks, after changing what groups they are in if they like; a
  // test calls `approve` itself. Someone without `groups` has no such claim at all.
  const button = (query: URLSearchParams, as: string, text: string, groups?: unknown) =>
    [
      `<form action="${escaped(at("approve"))}">`,
      ...[...query, ["as", as]].map(
        ([k = "", value = ""]) => `<input type="hidden" name="${escaped(k)}" value="${escaped(value)}">`,
      ),
      `<button>${escaped(text)}</button> `,
      Array.isArray(groups)
        ? `<label>groups <input name="groups" value="${escaped(groups.join(", "))}" placeholder="none"></label>`
        : "",
      "</form>",
    ].join("");
  const html = (parts: string[]) =>
    new Response(
      [
        '<!doctype html><meta name="viewport" content="width=device-width"><title>Fake provider</title>',
        "<style>body{font:18px/1.5 system-ui;margin:10vh auto;width:max-content;max-width:90vw}button,input{font:inherit}</style>",
        ...parts,
      ].join(""),
      { headers: { "content-type": "text/html; charset=utf-8" } },
    );
  const page = (query: URLSearchParams) =>
    html([
      "<h1>Fake provider</h1>",
      ...people.map((p) => button(query, p.sub, `Sign in as ${nameOf(p)}`, p.groups)),
      button(query, NOBODY, "Do not sign in"),
      `<p><a href="${escaped(at("sessions"))}">Who is signed in, and sign them out</a>`,
    ]);
  // Back-Channel Logout 1.0 §2.4: about one session, or with `sub` alone about all of a person's.
  const logoutToken = async (who: { sid?: string; sub?: string }, t: LogoutTwist = {}): Promise<string> => {
    const key = await keyFor(t.key);
    const now = Math.floor(Date.now() / 1000);
    const header = { alg: key.alg, kid: key.kid, typ: "logout+jwt" };
    const claims = {
      iss: issuer,
      aud: clientId,
      iat: now,
      exp: now + 120,
      jti: secret(),
      events: { [LOGOUT_EVENT]: {} },
      ...who,
    };
    const jwt = await signed(key, t.header?.(header) ?? header, t.claims?.(claims) ?? claims);
    secrets.push(jwt);
    return t.token?.(jwt) ?? jwt;
  };
  // Tells the client, whose address is taken from where the sign-in went back to.
  const signOut = async (who: { sid?: string; sub?: string }): Promise<number[]> => {
    const ended = [...sessions].filter(([sid, g]) =>
      who.sid === undefined ? g.person.sub === who.sub : sid === who.sid,
    );
    const clients = new Set(ended.map(([, g]) => new URL(g.query.get("redirect_uri") ?? "").origin));
    for (const [sid] of ended) sessions.delete(sid);
    const body = async () => new URLSearchParams({ logout_token: await logoutToken(who) });
    return Promise.all(
      [...clients].map(async (origin) => {
        const res = await fetch(`${origin}/oauth/oidc/backchannel-logout`, { method: "POST", body: await body() });
        return res.status;
      }),
    );
  };
  const sessionsPage = (said = "") => {
    const row = (g: Grant) =>
      [
        `<form method="post" action="${escaped(at("logout"))}">${escaped(nameOf(g.person))}`,
        `<input type="hidden" name="sid" value="${escaped(g.sid)}"><input type="hidden" name="sub" value="${escaped(g.person.sub)}">`,
        '<button name="everywhere" value="">Sign out here</button> <button name="everywhere" value="yes">Sign out everywhere</button></form>',
      ].join(" ");
    return html([
      "<h1>Signed in at the fake provider</h1>",
      said,
      ...(sessions.size ? [...sessions.values()].map(row) : ["<p>Nobody."]),
    ]);
  };
  const approve = (query: URLSearchParams): Response => {
    const as = query.get("as");
    const listed = people.find((p) => p.sub === as);
    const groups = query
      .get("groups")
      ?.split(",")
      .map((g) => g.trim())
      .filter(Boolean);
    const person = listed && groups ? { ...listed, groups } : listed;
    if ((!person && as !== NOBODY) || query.get("client_id") !== clientId) return refusal("invalid_request");
    const code = person ? minted() : undefined;
    if (person && code) codes.set(code, { person, sid: secret(8), query, used: false });
    const said: Record<string, string> = code ? { code } : { error: "access_denied" };
    const answer = new URLSearchParams({ ...said, state: query.get("state") ?? "", iss: issuer });
    const to = `${query.get("redirect_uri")}?${state.twist.answer?.(answer) ?? answer}`;
    return new Response(null, { status: 302, headers: { Location: to } });
  };

  const ENDPOINTS: Record<string, Endpoint> = {
    "/.well-known/openid-configuration": "discovery",
    "/authorize": "authorize",
    "/approve": "approve",
    "/token": "token",
    "/jwks": "jwks",
    "/userinfo": "userinfo",
    "/sessions": "sessions",
    "/logout": "logout",
  };
  const handle = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const path = url.pathname.slice(url.pathname.indexOf(`${base}/`) + base.length);
    const endpoint = ENDPOINTS[path];
    if (!endpoint) return new Response(`fake provider: no route for ${url.pathname}`, { status: 404 });
    const body = new URLSearchParams(req.method === "POST" ? await req.text() : "");
    requests.push({ endpoint, method: req.method, url, headers: req.headers, body });
    await state.hold?.(endpoint);
    const twisted = state.twist.respond?.(endpoint, req);
    if (twisted) return twisted;
    if (endpoint === "discovery") return Response.json(state.twist.metadata?.(metadata()) ?? metadata());
    if (endpoint === "authorize") return page(url.searchParams);
    if (endpoint === "approve") return approve(url.searchParams);
    if (endpoint === "token") return token(req, body);
    if (endpoint === "sessions") return sessionsPage();
    if (endpoint === "logout") {
      const [sid = "", sub = ""] = [body.get("sid"), body.get("sub")].map((x) => x ?? undefined);
      const answers = await signOut(body.get("everywhere") ? { sub } : { sid, sub });
      return sessionsPage(`<p>Told ${answers.length} client(s), who answered ${answers.join(", ") || "nothing"}.`);
    }
    return endpoint === "jwks" ? jwks() : userinfo(req);
  };

  return {
    issuer,
    clientId,
    clientSecret,
    people,
    requests,
    secrets,
    handle,
    logoutToken,
    twist: (t: Twist) => {
      state.twist = t;
    },
    // Has an endpoint wait before it answers; without `until`, no longer.
    hold: (endpoint: Endpoint, until?: () => Promise<unknown>) => {
      state.hold = until && ((e) => (e === endpoint ? until() : undefined));
    },
    // New signing key, the old one no longer published.
    rotate: async (alg: Key["alg"] = "RS256") => {
      state.key = newKey(alg);
      await state.key;
    },
    // What clicking a person's name on the page answers: the callback's URL.
    approve: async (authorizationUrl: string, sub: string): Promise<string> => {
      const { searchParams } = new URL(authorizationUrl);
      return approve(new URLSearchParams([...searchParams, ["as", sub]])).headers.get("location") ?? "";
    },
  };
};
export type FakeOidc = ReturnType<typeof fakeOidc>;

// One on a port of its own.
export const serveFakeOidc = (o: Omit<Parameters<typeof fakeOidc>[0], "issuer"> & { path?: string } = {}) => {
  // The port each request came from: the same twice is a connection used again.
  const peers: number[] = [];
  const srv = Bun.serve({
    // On every address, the port may be one that another program has on this one.
    hostname: "127.0.0.1",
    port: 0,
    fetch: (req, server): Promise<Response> => {
      peers.push(server.requestIP(req)?.port ?? 0);
      return fake.handle(req);
    },
  });
  const fake = fakeOidc({ ...o, issuer: `http://127.0.0.1:${srv.port}${o.path ?? "/oidc"}` });
  return { ...fake, peers, stop: () => srv.stop(true) };
};
