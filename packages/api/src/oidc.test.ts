import { afterAll, afterEach, expect, setSystemTime, test } from "bun:test";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DeviceAsk } from "@skoop/contract";
import {
  configureLog,
  createSession,
  createUser,
  type Db,
  deleteUser,
  digest,
  getSession,
  getUser,
  getUserByName,
  hashPassword,
  log,
  listUsers,
  oidcProvider,
  openDb,
  parseConfig,
  revokeUserAuth,
  signingKey,
  signInIdentity,
  updateUser,
} from "@skoop/core";
import { type LogoutTwist, type Person, serveFakeOidc, type Twist, unwrap } from "@skoop/core/test";
import { oauth } from "./oauth";

const root = mkdtempSync(join(tmpdir(), "skoop-oidc-"));
const key = unwrap(await signingKey(join(root, "oauth.pem")));
const LENA = { sub: "u-1", preferred_username: "lena" };
const PEOPLE: Person[] = [LENA, { sub: "u-2", preferred_username: "lena" }, { sub: "u-3", preferred_username: "omar" }];

// Every line any test here logs, at debug: none may hold a secret (afterEach).
const lines: string[] = [];
configureLog({
  sinks: [(level, msg, fields) => lines.push(JSON.stringify({ level, msg, ...fields }))],
  level: "debug",
});
const secrets: (() => string[])[] = [];
const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  setSystemTime();
  const logged = lines.splice(0).join("\n");
  const held = secrets.splice(0).flatMap((s) => s());
  await Promise.all(stops.splice(0).map((stop) => stop()));
  expect(held.filter((s) => logged.includes(s))).toEqual([]);
});
afterAll(() => configureLog({ sinks: [], level: "info" }));
const logged = (msg: string): Record<string, unknown>[] =>
  lines.map((l) => JSON.parse(l)).filter((l: { msg: string }) => l.msg === msg);

type Options = {
  people?: Person[];
  path?: string;
  clientSecret?: string;
  oidc?: Record<string, unknown> & { groups_claim?: string };
  scim?: Record<string, unknown>;
  daemon?: Record<string, unknown>;
  // Sent with every request, as a proxy would.
  headers?: Record<string, string>;
  setupFile?: string;
  // Instead of fresh ones: the same Skoop, started with another config.
  db?: Db;
  idp?: ReturnType<typeof serveFakeOidc>;
};
// A Skoop with a provider beside it, both fresh.
const rig = ({
  people = PEOPLE,
  path,
  clientSecret,
  oidc = {},
  scim,
  daemon = {},
  headers = {},
  setupFile,
  ...given
}: Options = {}) => {
  const idp = given.idp ?? serveFakeOidc({ people, path, clientSecret });
  const config = unwrap(
    parseConfig({
      daemon,
      auth: {
        oidc: { issuer: idp.issuer, client_id: idp.clientId, client_secret: idp.clientSecret, ...oidc },
        ...(scim && { scim: { token: "t".repeat(40), token_expires: "2999-12-31", ...scim } }),
      },
    }),
  );
  const db = given.db ?? unwrap(openDb(":memory:"));
  const asks: DeviceAsk[] = [];
  const auth = oauth({ db, config, key, cliSecret: "cli", setupFile, onDevicePending: (d) => asks.push(d) });
  const srv = Bun.serve({ port: 0, routes: auth.routes });
  const origin = `http://localhost:${srv.port}`;
  const transient: string[] = [];
  secrets.push(() => [...idp.secrets, idp.clientSecret, ...transient]);
  stops.push(
    () => idp.stop(),
    () => srv.stop(true),
  );
  // Keeps cookies as a browser does, each sent to its own path only. `site` is
  // where the page it is on lives, which it says in sec-fetch-site.
  const browser = (site = "same-origin") => {
    const jar = new Map<string, Bun.Cookie>();
    const go = async (to: string, init: RequestInit = {}): Promise<Response> => {
      const { pathname, search } = new URL(to, origin);
      const sent = [...jar.values()].filter((c) => c.path === "/" || `${pathname}/`.startsWith(`${c.path}/`));
      const res = await fetch(`${origin}${pathname}${search}`, {
        redirect: "manual",
        ...init,
        headers: {
          ...(site ? { "sec-fetch-site": site } : {}),
          ...headers,
          cookie: sent.map((c) => `${c.name}=${c.value}`).join("; "),
        },
      });
      for (const c of res.headers.getSetCookie().map((raw) => Bun.Cookie.parse(raw)))
        if (c.maxAge === 0) jar.delete(c.name);
        else jar.set(c.name, c);
      return res;
    };
    const start = async (back?: string): Promise<URL> => {
      const q = back === undefined ? "" : `?${new URLSearchParams({ return: back })}`;
      const res = await go(`/oauth/oidc/start${q}`);
      expect(res.status).toBe(302);
      const to = new URL(res.headers.get("location") ?? "", origin);
      expect(to.pathname).not.toBe("/login");
      transient.push(...["state", "nonce"].flatMap((k) => to.searchParams.get(k) ?? []));
      transient.push(
        ...[...jar].flatMap(([k, c]) => (k.startsWith("skoop_oidc_") ? [c.value, String(held(c).verifier)] : [])),
      );
      return to;
    };
    return {
      jar,
      go,
      start,
      signIn: async (sub = LENA.sub, back?: string) => go(await idp.approve((await start(back)).href, sub)),
      session: () => jar.get("skoop_as")?.value ?? "",
      pending: () => [...jar.keys()].filter((k) => k.startsWith("skoop_oidc_")),
    };
  };
  const calls = (endpoint: string) => idp.requests.filter((r) => r.endpoint === endpoint);
  return {
    idp,
    db,
    auth,
    asks,
    origin,
    browser,
    calls,
    transient,
    names: () => unwrap(listUsers(db)).map((u) => u.name),
  };
};
// What an attempt's cookie holds, before the seal; and one rewritten with the seal it had.
const held = (c: Bun.Cookie | undefined): Record<string, unknown> =>
  JSON.parse(Buffer.from(c?.value.split(".")[0] ?? "", "base64url").toString());
const rewritten = (c: Bun.Cookie | undefined, change: Record<string, unknown>) =>
  new Bun.Cookie(
    c?.name ?? "",
    `${Buffer.from(JSON.stringify({ ...held(c), ...change })).toString("base64url")}.${c?.value.split(".")[1]}`,
    { path: "/oauth/oidc" },
  );
const locationOf = (res: Response) => new URL(res.headers.get("location") ?? "", "http://nowhere");
const errorOf = (res: Response) => {
  expect([res.status, res.headers.get("location")]).toEqual([302, expect.any(String)]);
  const to = locationOf(res);
  return to.pathname === "/login" ? to.searchParams.get("error") : `signed in, at ${to.pathname}`;
};

// ---- the way in ---------------------------------------------------------------

test("a first sign-in makes a viewer, the next one finds them, whatever they are called by then", async () => {
  const people = [{ ...LENA }];
  const { db, browser, names, idp } = rig({ people });
  const laptop = browser();
  const res = await laptop.signIn();
  expect([res.status, res.headers.get("location"), res.headers.get("cache-control")]).toEqual([302, "/", "no-store"]);
  const user = unwrap(getSession(db, laptop.session()))?.user;
  expect(user).toMatchObject({ name: "lena", role: "viewer", passwordHash: null });
  expect(laptop.pending()).toEqual([]);
  expect(logged("user made")).toMatchObject([
    { level: "info", issuer: idp.issuer, subject: "u-1", "user.name": "lena" },
  ]);

  unwrap(updateUser(db, user?.id ?? 0, { role: "manager" }));
  people.splice(0, 1, { sub: "u-1", preferred_username: "magdalena" });
  const phone = browser();
  await phone.signIn();
  expect(unwrap(getSession(db, phone.session()))?.user).toMatchObject({ id: user?.id, name: "lena", role: "manager" });
  expect(names()).toEqual(["lena"]);
  expect(logged("user made")).toHaveLength(1);
  expect(logged("login")).toMatchObject([
    { level: "info", issuer: idp.issuer, subject: "u-1", "user.name": "lena" },
    { level: "info", issuer: idp.issuer, subject: "u-1", "user.name": "lena" },
  ]);
});

test("signing in as someone else ends the web app's tokens of whoever was there before", async () => {
  const { browser, origin } = rig();
  const tab = browser();
  await tab.signIn("u-1");
  const redeem = async () => {
    const code = locationOf(await tab.go(authorize(origin))).searchParams.get("code") ?? "";
    const fields = { grant_type: "authorization_code", code, redirect_uri: `${origin}/callback` };
    const body = new URLSearchParams({ client_id: "skoop-web", code_verifier: verifier, ...fields });
    return (await tab.go("/oauth/token", { method: "POST", body })).status;
  };
  expect(await redeem()).toBe(200);
  expect([...tab.jar.keys()].toSorted()).toEqual(["skoop_as", "skoop_at", "skoop_rt"]);
  await tab.signIn("u-3");
  expect([...tab.jar.keys()]).toEqual(["skoop_as"]);
  expect(await redeem()).toBe(200);
});

test("a start from another site leaves a live sign-in alone, and signs in where there is none", async () => {
  const { browser, db, idp } = rig();
  for (const site of ["cross-site", "same-site"]) {
    const fresh = browser(site);
    expect(errorOf(await fresh.signIn("u-1"))).toBe("signed in, at /");
    const session = fresh.session();
    const asked = idp.requests.length;
    const res = await fresh.go(`/oauth/oidc/start?${new URLSearchParams({ return: CONTINUE })}`);
    expect([res.status, res.headers.get("location"), res.headers.getSetCookie()]).toEqual([302, "/", []]);
    expect([fresh.session(), fresh.pending(), idp.requests.length]).toEqual([session, [], asked]);
    // Ended or expired, it is no sign-in to protect.
    db.$client.run("UPDATE sessions SET expires_at = 1");
    expect((await fresh.start()).pathname).toBe("/oidc/authorize");
  }
});

test("a start from this site, from the address bar or without the header goes on as before", async () => {
  const { browser, db } = rig();
  for (const site of ["same-origin", "none", ""]) {
    const tab = browser(site);
    await tab.signIn("u-1");
    await tab.signIn("u-3");
    expect([site, unwrap(getSession(db, tab.session()))?.user.name]).toEqual([site, "omar"]);
  }
});

test("status names the provider only where its sign-in would work", async () => {
  const provider = async (r: ReturnType<typeof rig>) => {
    unwrap(createUser(r.db, { name: "elias", role: "owner" }));
    return (await (await r.browser().go("/oauth/status")).json()).provider;
  };
  const name = { name: "Halden ID" };
  expect(await provider(rig())).toBe("OpenID Connect");
  expect(await provider(rig({ oidc: name }))).toBe("Halden ID");
  const lan = { host: "skoop.lan:5700" };
  expect(await provider(rig({ oidc: name, headers: lan }))).toBeUndefined();
  expect(await provider(rig({ oidc: { ...name, allow_http: true }, headers: lan }))).toBe("Halden ID");
  const listed = { daemon: { origins: ["https://skoop.example.com"] }, oidc: name };
  const proxied = { "x-forwarded-host": "skoop.example.com", "x-forwarded-proto": "https" };
  expect(await provider(rig({ ...listed, headers: proxied }))).toBe("Halden ID");
  expect(await provider(rig(listed))).toBeUndefined();
});

test("nobody is matched by name or email: a taken name gets a number, compared without case", async () => {
  const { db, browser, names } = rig({
    people: [LENA, { sub: "u-2", preferred_username: "lena", email: "lena@example.com" }],
  });
  const local = unwrap(createUser(db, { name: "Lena", role: "owner", passwordHash: "x" }));
  const first = browser();
  await first.signIn("u-1");
  await browser().signIn("u-2");
  expect(names().toSorted()).toEqual(["Lena", "lena2", "lena3"]);
  expect(unwrap(getSession(db, first.session()))?.user.id).not.toBe(local.id);
  expect(unwrap(getUserByName(db, "Lena"))).toEqual(local);
});

test("someone without a username is called by their name, and without either simply user", async () => {
  const people = [
    { sub: "u-1", name: "Lena Berg" },
    { sub: "u-2", preferred_username: 7 },
    { sub: "u-3", preferred_username: "omar@example.com", name: "Omar" },
  ];
  const { browser, names } = rig({ people });
  for (const { sub } of people) await browser().signIn(sub);
  expect(names().toSorted()).toEqual(["Lena-Berg", "omar", "user"]);
});

test("someone removed in Skoop starts over as a new viewer", async () => {
  const { db, browser } = rig();
  const tab = browser();
  await tab.signIn();
  const old = unwrap(getSession(db, tab.session()))?.user.id ?? 0;
  unwrap(deleteUser(db, old));
  await tab.signIn();
  expect(unwrap(getSession(db, tab.session()))?.user).toMatchObject({ name: "lena", role: "viewer" });
  expect(unwrap(getSession(db, tab.session()))?.user.id).not.toBe(old);
});

test("an install without an owner stays claimable, with the same code, after a provider sign-in", async () => {
  const { auth, browser } = rig();
  const code = auth.setupToken() ?? "";
  const tab = browser();
  expect(errorOf(await tab.signIn())).toBe("signed in, at /");
  expect(auth.setupToken()).toBe(code);
  expect(await (await tab.go("/oauth/status")).json()).toEqual({
    claimable: true,
    user: { name: "lena", role: "viewer" },
  });
  const claim = { token: code, name: "elias", password: "correct horse" };
  const res = await tab.go("/oauth/claim", { method: "POST", body: JSON.stringify(claim) });
  expect([res.status, await res.json()]).toEqual([201, { name: "elias", role: "owner" }]);
});

test("off without config, and at an address that is not Skoop's", async () => {
  const config = unwrap(parseConfig({}));
  const { routes } = oauth({ db: unwrap(openDb(":memory:")), config, key, cliSecret: "cli" });
  const srv = Bun.serve({ port: 0, routes });
  stops.push(() => srv.stop(true));
  expect(await (await fetch(`http://localhost:${srv.port}/oauth/status`)).json()).toEqual({
    claimable: true,
    user: null,
  });
  for (const path of ["start", "callback?state=x&code=y"])
    expect((await fetch(`http://localhost:${srv.port}/oauth/oidc/${path}`)).status).toBe(404);

  const listed = rig({ daemon: { origins: ["https://skoop.example.com"] } });
  expect((await listed.browser().go("/oauth/oidc/start")).status).toBe(400);
  expect((await listed.browser().go("/oauth/oidc/callback")).status).toBe(400);
});

// ---- roles from groups --------------------------------------------------------------

const GROUPS = { owner_groups: ["/admin"], manager_groups: ["crew", "staff"], viewer_groups: ["family", "crew"] };
// Someone whose groups a test changes between sign-ins, beside an owner with a password.
const grouped = (groups: unknown, o: Options = {}) => {
  const people: Person[] = [];
  const give = (value: unknown) =>
    void people.splice(0, 1, {
      ...LENA,
      ...(value === undefined ? {} : { [o.oidc?.groups_claim ?? "groups"]: value }),
    });
  give(groups);
  const r = rig({ ...o, people, oidc: { ...GROUPS, ...o.oidc } });
  const roles = () => Object.fromEntries(unwrap(listUsers(r.db)).map((u) => [u.name, u.role]));
  const elias = () => unwrap(createUser(r.db, { name: "elias", role: "owner", passwordHash: "x" }));
  return { ...r, give, roles, elias };
};

test("groups: the highest match wins, compared exactly, a single string being one group", async () => {
  for (const [groups, role] of [
    [["family"], "viewer"],
    [["staff", "other"], "manager"],
    [["family", "crew"], "manager"],
    [["crew", "/admin", "family"], "owner"],
    ["family", "viewer"],
  ] as const) {
    const { browser, roles, elias } = grouped(groups);
    elias();
    expect(errorOf(await browser().signIn())).toBe("signed in, at /");
    expect([groups, roles().lena]).toEqual([groups, role]);
  }
  for (const groups of [[], ["Family"], ["admin"], ["family "], "family crew", ""]) {
    const { browser, names, calls } = grouped(groups);
    const tab = browser();
    expect([groups, errorOf(await tab.signIn())]).toEqual([groups, "denied"]);
    expect([tab.session(), names(), calls("userinfo")]).toEqual(["", [], []]);
    expect(logged("login refused")).toMatchObject([
      { level: "warn", subject: "u-1", why: expect.stringContaining("group") },
    ]);
    lines.splice(0);
  }
});

test("groups: a change shows at the next sign-in, and the log has it", async () => {
  const { browser, give, roles, elias } = grouped(["family"]);
  elias();
  await browser().signIn();
  give(["crew"]);
  expect(roles().lena).toBe("viewer");
  await browser().signIn();
  expect(roles().lena).toBe("manager");
  expect(logged("role changed")).toMatchObject([{ level: "info", "user.name": "lena", from: "viewer", to: "manager" }]);
});

test("groups: losing them all refuses the sign-in and ends every other one", async () => {
  const { browser, db, give, roles, elias, calls } = grouped(["crew"]);
  elias();
  const laptop = browser();
  await laptop.signIn();
  give([]);
  const phone = browser();
  expect(errorOf(await phone.signIn())).toBe("denied");
  expect([phone.session(), unwrap(getSession(db, laptop.session()))]).toEqual(["", undefined]);
  // Turned off, so that no other way in is left either.
  expect(db.$client.query("SELECT off_by FROM users WHERE name = 'lena'").get()).toEqual({ off_by: '["groups"]' });
  expect(calls("token")).toHaveLength(2);
  give(["crew"]);
  expect(errorOf(await phone.signIn())).toBe("signed in, at /");
  expect(roles().lena).toBe("manager");
  expect(logged("turned on")).toMatchObject([{ level: "info", "user.name": "lena", by: "groups" }]);
});

test("someone an owner turned off is told so at the provider's sign-in, and gets no session", async () => {
  const { browser, db, elias } = grouped(["crew"]);
  elias();
  await browser().signIn();
  const id = unwrap(getUserByName(db, "lena"))?.id ?? 0;
  unwrap(updateUser(db, id, { turn: { off: "owner" } }));
  const phone = browser();
  expect([errorOf(await phone.signIn()), phone.session()]).toEqual(["off", ""]);
  expect(logged("login refused")).toMatchObject([
    { level: "warn", "user.name": "lena", why: expect.stringContaining("turned off by owner") },
  ]);
});

test("groups: a malformed claim refuses, and changes nobody", async () => {
  const { browser, db, give, roles, elias, calls } = grouped(["crew"]);
  elias();
  const laptop = browser();
  await laptop.signIn();
  for (const groups of [null, ["crew", 7], { crew: true }, 12]) {
    give(groups);
    lines.splice(0);
    expect([groups, errorOf(await browser().signIn())]).toEqual([groups, "failed"]);
    expect(logged("login refused")).toMatchObject([
      { level: "warn", subject: "u-1", why: expect.stringMatching(/"groups" claim is not a list/) },
    ]);
  }
  expect(roles()).toEqual({ elias: "owner", lena: "manager" });
  expect(unwrap(getSession(db, laptop.session()))?.user.name).toBe("lena");
  expect(calls("userinfo")).toEqual([]);
});

test("groups: no claim at all may be a mistake in the setup or no group, for someone new or whose role was never a group's", async () => {
  // Which of the two it is, nobody can tell from here.
  const missing = expect.stringMatching(/no "groups" claim.*in no group.*scopes.*groups_claim/);
  const stranger = grouped(undefined);
  expect(errorOf(await stranger.browser().signIn())).toBe("ungrouped");
  expect([stranger.roles(), stranger.calls("userinfo")]).toEqual([{}, [expect.anything()]]);
  expect(logged("login refused")).toMatchObject([{ level: "warn", subject: "u-1", why: missing }]);

  // In before any groups were set, as the owner's viewer turned manager.
  const { browser, db, roles, elias, idp } = grouped(undefined);
  elias();
  const lena = unwrap(signInIdentity(db, { issuer: idp.issuer, subject: "u-1", name: "lena" }));
  const id = lena.kind === "in" ? lena.user.id : 0;
  unwrap(updateUser(db, id, { role: "manager" }));
  const session = unwrap(createSession(db, id, Temporal.Duration.from({ days: 1 })));
  expect(errorOf(await browser().signIn())).toBe("ungrouped");
  expect(roles()).toEqual({ elias: "owner", lena: "manager" });
  expect(unwrap(getSession(db, session))?.user.name).toBe("lena");
});

test("groups in auth.scim only: someone the provider has not sent is refused like one without a claim, and the log says why", async () => {
  const { browser, names } = rig({ scim: { viewer_groups: ["family"] } });
  const tab = browser();
  expect([errorOf(await tab.signIn()), tab.session(), names()]).toEqual(["ungrouped", "", []]);
  expect(logged("login refused")).toMatchObject([
    { level: "warn", subject: "u-1", code: "ungrouped", why: expect.stringContaining("has not sent them over SCIM") },
  ]);
});

test("groups: no claim at all means no group left for someone who got in by one, as Keycloak says it", async () => {
  const { browser, db, give, elias } = grouped(["crew"]);
  elias();
  const laptop = browser();
  await laptop.signIn();
  give(undefined);
  expect(errorOf(await browser().signIn())).toBe("denied");
  expect(unwrap(getSession(db, laptop.session()))).toBeUndefined();
  expect(unwrap(getUserByName(db, "lena"))?.active).toBe(false);
  // Still so the time after, and over once they are in a group again.
  expect(errorOf(await browser().signIn())).toBe("denied");
  give(["family"]);
  expect(errorOf(await browser().signIn())).toBe("signed in, at /");

  // The only owner is let in even when groups were turned on without the claim.
  const early = grouped(undefined);
  unwrap(signInIdentity(early.db, { issuer: early.idp.issuer, subject: "u-1", name: "lena" }));
  early.db.$client.run("UPDATE users SET role = 'owner'");
  expect(errorOf(await early.browser().signIn())).toBe("signed in, at /");
  expect(early.roles()).toEqual({ lena: "owner" });
  lines.splice(0);

  const last = grouped(["/admin"]);
  await last.browser().signIn();
  last.give(undefined);
  expect(errorOf(await last.browser().signIn())).toBe("signed in, at /");
  expect(last.roles()).toEqual({ lena: "owner" });
  expect(logged("last owner kept")).toMatchObject([{ level: "warn", role: "no claim" }]);
});

test("groups: from UserInfo when the ID token has none, never against what the ID token says", async () => {
  const late = grouped(["crew"]);
  late.elias();
  late.idp.twist({ claims: without("groups") });
  expect(errorOf(await late.browser().signIn())).toBe("signed in, at /");
  expect(late.roles().lena).toBe("manager");
  expect(late.calls("userinfo")).toHaveLength(1);

  const early = grouped(["family"]);
  early.elias();
  early.idp.twist({ userinfo: (c) => ({ ...c, groups: ["/admin"] }) });
  await early.browser().signIn();
  expect([early.roles().lena, early.calls("userinfo")]).toEqual(["viewer", []]);

  const other = grouped(["crew"]);
  other.elias();
  other.idp.twist({ claims: without("groups"), userinfo: (c) => ({ ...c, sub: "u-9" }) });
  expect(errorOf(await other.browser().signIn())).toBe("failed");
  expect(other.roles()).toEqual({ elias: "owner" });
});

test("groups: the claim's name is a setting, taken as it is", async () => {
  for (const groups_claim of ["https://example.com/roles", "realm.roles", "constructor"]) {
    const { browser, roles, elias, give } = grouped(["crew"], { oidc: { groups_claim } });
    elias();
    await browser().signIn();
    expect(roles().lena).toBe("manager");
    give(undefined);
    expect(errorOf(await browser().signIn())).toBe("denied");
  }
});

test("groups: the last owner is let in as owner whatever they say, with a warning, until there is another", async () => {
  const { browser, db, give, roles } = grouped(["/admin"]);
  await browser().signIn();
  for (const groups of [["family"], []]) {
    give(groups);
    const tab = browser();
    expect(errorOf(await tab.signIn())).toBe("signed in, at /");
    expect(unwrap(getSession(db, tab.session()))?.user.role).toBe("owner");
  }
  expect(logged("last owner kept")).toMatchObject([
    { level: "warn", "user.name": "lena", role: "viewer" },
    { level: "warn", "user.name": "lena", role: "none" },
  ]);
  // One who has no way to sign in is no help to anybody.
  unwrap(createUser(db, { name: "ghost", role: "owner" }));
  expect(errorOf(await browser().signIn())).toBe("signed in, at /");
  unwrap(createUser(db, { name: "elias", role: "owner", passwordHash: "x" }));
  expect(errorOf(await browser().signIn())).toBe("denied");
  expect(unwrap(getUserByName(db, "lena"))?.active).toBe(false);
  expect(roles()).toEqual({ elias: "owner", ghost: "owner", lena: "viewer" });
});

test("groups on an install without an owner: one of owner_groups takes it, and the setup code is gone", async () => {
  const setupFile = join(root, "setup.code");
  const { browser, auth, give, roles } = grouped(["family"], { setupFile });
  const code = auth.setupToken() ?? "";
  const tab = browser();
  const status = async () => (await tab.go("/oauth/status")).json();
  expect(await status()).toEqual({ claimable: true, user: null, provider: "OpenID Connect" });
  expect(errorOf(await tab.signIn())).toBe("signed in, at /");
  expect([roles(), auth.setupToken(), existsSync(setupFile)]).toEqual([{ lena: "viewer" }, code, true]);
  expect(await status()).toMatchObject({ claimable: true });

  give(["/admin"]);
  await tab.signIn();
  expect([roles(), auth.setupToken(), existsSync(setupFile)]).toEqual([{ lena: "owner" }, undefined, false]);
  expect(await status()).toMatchObject({ claimable: false, user: { role: "owner" } });
  const claim = JSON.stringify({ token: code, name: "eve", password: "correct horse" });
  expect((await tab.go("/oauth/claim", { method: "POST", body: claim })).status).toBe(409);
  expect(logged("claimed")).toMatchObject([{ "user.name": "lena", subject: "u-1" }]);
});

test("groups: two of owner_groups who take an install at once both own it", async () => {
  const people = ["u-1", "u-2"].map((sub) => ({ sub, preferred_username: sub, groups: ["/admin"] }));
  const { browser, db } = rig({ people, oidc: GROUPS });
  const both = await Promise.all(people.map(({ sub }) => browser().signIn(sub)));
  expect(both.map(errorOf)).toEqual(["signed in, at /", "signed in, at /"]);
  expect(unwrap(listUsers(db)).map((u) => u.role)).toEqual(["owner", "owner"]);
});

test("the claim page hears of the provider only when its groups can make an owner", async () => {
  const provider = async (oidc: Record<string, unknown>) =>
    (await (await rig({ oidc }).browser().go("/oauth/status")).json()).provider;
  expect(await provider({})).toBeUndefined();
  expect(await provider({ viewer_groups: ["family"] })).toBeUndefined();
  expect(await provider({ owner_groups: ["/admin"] })).toBe("OpenID Connect");
});

// ---- linking one's own account ------------------------------------------------------

const PASSWORD = "correct horse";
const HASH = await hashPassword(PASSWORD);
// elias, signed in with a password in `tab`, beside a provider he is not known at.
const linking = async (o: Options = {}) => {
  const r = rig({ people: [{ ...LENA, groups: ["/admin"] }, ...PEOPLE.slice(1)], ...o });
  const elias = unwrap(createUser(r.db, { name: "elias", role: "owner", passwordHash: HASH }));
  const tab = r.browser();
  const post = (path: string, body: unknown, at = tab) => at.go(path, { method: "POST", body: JSON.stringify(body) });
  const enter = async (at = tab, name = "elias") =>
    expect((await post("/oauth/login", { name, password: PASSWORD }, at)).status).toBe(200);
  await enter();
  const ask = async (password: string | undefined = PASSWORD, at = tab) => {
    const res = await post("/oauth/oidc/link", password === undefined ? {} : { password }, at);
    const body: { url?: string; code?: string } = await res.json();
    if (body.url)
      r.transient.push(...["state", "nonce"].flatMap((k) => new URL(body.url ?? "").searchParams.get(k) ?? []));
    return { status: res.status, ...body };
  };
  const link = async (sub = "u-1") => tab.go(await r.idp.approve((await ask()).url ?? "", sub));
  const identities = () => r.db.$client.query("SELECT subject, user_id FROM identities ORDER BY subject").all();
  const role = () => unwrap(getUserByName(r.db, "elias"))?.role;
  return { ...r, elias, tab, post, enter, ask, link, identities, role };
};
const linkResult = (res: Response) => {
  const to = locationOf(res);
  return [res.status, to.pathname, to.searchParams.get("link")];
};

test("linking: with the password again, the account at the provider is a second way into the same one", async () => {
  const { tab, elias, ask, idp, identities, browser, db, names } = await linking();
  const session = tab.session();
  const { url = "" } = await ask();
  const { url: another = "" } = await ask();
  // Not whoever happens to be signed in there.
  expect(new URL(url).searchParams.get("prompt")).toBe("login");
  expect(linkResult(await tab.go(await idp.approve(url, "u-1")))).toEqual([302, "/settings", "ok"]);
  expect(identities()).toEqual([{ subject: "u-1", user_id: elias.id }]);
  expect([tab.session(), names()]).toEqual([session, ["elias"]]);
  expect(logged("linked")).toMatchObject([{ level: "info", "user.name": "elias", issuer: idp.issuer, subject: "u-1" }]);
  const phone = browser();
  await phone.signIn("u-1");
  expect(unwrap(getSession(db, phone.session()))?.user.id).toBe(elias.id);
  // One is enough.
  expect(await ask()).toMatchObject({ status: 409, code: "linked" });
  expect(linkResult(await tab.go(await idp.approve(another, "u-2")))[2]).toBe("linked");
  expect([tab.pending(), identities()]).toEqual([[], [{ subject: "u-1", user_id: elias.id }]]);
});

test("linking: needs a live sign-in, this page and the right password, counted with the login's", async () => {
  const { tab, ask, browser, idp, calls, db } = await linking();
  expect(await ask(PASSWORD, browser())).toMatchObject({ status: 401 });
  expect(await ask(PASSWORD, browser("cross-site"))).toMatchObject({ status: 403 });
  expect(await ask("wrong")).toMatchObject({ status: 403, code: "password" });
  expect(await ask("")).toMatchObject({ status: 403, code: "password" });
  expect(tab.pending()).toEqual([]);
  for (let i = 0; i < 8; i++) await ask("wrong");
  expect(await ask()).toMatchObject({ status: 429, code: "throttled" });
  const login = { method: "POST", body: JSON.stringify({ name: "elias", password: PASSWORD }) };
  expect((await browser().go("/oauth/login", login)).status).toBe(429);
  expect([idp.requests, calls("token")]).toEqual([[], []]);
  expect(db.$client.query("SELECT * FROM identities").all()).toEqual([]);
});

test("linking: someone who has no password is not asked for one", async () => {
  const { db, browser, ask, idp } = await linking();
  const old = unwrap(signInIdentity(db, { issuer: "https://gone.example", subject: "s", name: "nora" }));
  const tab = browser();
  const raw = unwrap(createSession(db, old.user?.id ?? 0, Temporal.Duration.from({ days: 1 })));
  tab.jar.set("skoop_as", new Bun.Cookie("skoop_as", raw, { path: "/oauth" }));
  const { url = "" } = await ask("", tab);
  expect(linkResult(await tab.go(await idp.approve(url, "u-3")))[2]).toBe("ok");
});

test("linking: only for the person who asked, while they are signed in", async () => {
  const { tab, ask, idp, db, identities, enter, elias } = await linking();
  unwrap(createUser(db, { name: "mallory", role: "viewer", passwordHash: HASH }));
  const first = await idp.approve((await ask()).url ?? "", "u-1");
  await enter(tab, "mallory");
  expect(linkResult(await tab.go(first))).toEqual([302, "/settings", "expired"]);
  await enter();
  const second = await idp.approve((await ask()).url ?? "", "u-1");
  unwrap(revokeUserAuth(db, elias.id));
  expect(linkResult(await tab.go(second))).toEqual([302, "/settings", "expired"]);
  expect(identities()).toEqual([]);
});

test("linking and signing in never turn into each other", async () => {
  const { tab, identities, db } = await linking();
  // A sign-in that comes back while someone is signed in is a sign-in.
  await tab.signIn("u-2");
  expect(identities()).toMatchObject([{ subject: "u-2" }]);
  expect(unwrap(getSession(db, tab.session()))?.user.name).toBe("lena");
  // A link that comes back where nobody is signed in is nothing.
  const { tab: other, ask: asks, idp: provider, identities: linked, names } = await linking();
  const callback = await provider.approve((await asks()).url ?? "", "u-1");
  other.jar.delete("skoop_as");
  expect(linkResult(await other.go(callback))[2]).toBe("expired");
  expect([linked(), names(), other.session()]).toEqual([[], ["elias"], ""]);
  // Nor in another browser.
  const third = await linking();
  const elsewhere = await third.idp.approve((await third.ask()).url ?? "", "u-3");
  expect(errorOf(await third.browser().go(elsewhere))).toBe("expired");
  expect([third.identities(), third.names()]).toEqual([[], ["elias"]]);
});

test("linking: an account at the provider that is someone else here is refused, and nobody is merged", async () => {
  const { browser, link, identities, names, tab } = await linking();
  await browser().signIn("u-1");
  const before = identities();
  expect(linkResult(await link("u-1"))[2]).toBe("taken");
  expect([identities(), names().toSorted()]).toEqual([before, ["elias", "lena"]]);
  expect(tab.session()).not.toBe("");
  expect(logged("link refused")).toMatchObject([{ level: "warn", "user.name": "elias", code: "taken" }]);
});

test("linking: a provider that does not ask to sign in again is refused, by its answer or by auth_time", async () => {
  for (const error of ["login_required", "interaction_required"]) {
    const { link, idp, identities } = await linking();
    idp.twist({ answer: answered({ error }) });
    expect(linkResult(await link())[2]).toBe("reauth");
    expect(identities()).toEqual([]);
  }
  const stale = await linking();
  stale.idp.twist({ claims: (c) => ({ ...c, auth_time: now() - 3600 }) });
  expect(linkResult(await stale.link())[2]).toBe("reauth");
  expect(stale.identities()).toEqual([]);
  // By the provider's own clock, which may be off; and one that does not say is believed.
  for (const claims of [
    (c: Record<string, unknown>) => ({ ...c, iat: now() - 7200, auth_time: now() - 7205 }),
    without("auth_time"),
  ]) {
    const { link, idp } = await linking();
    idp.twist({ claims });
    expect(linkResult(await link())[2]).toBe("ok");
  }
});

test("linking with groups set: the rules of a sign-in, and a refusal takes nothing away", async () => {
  const people = [{ sub: "crew", groups: ["crew"] }, { sub: "none", groups: [] }, { sub: "unset" }];
  const { tab, link, db, role, identities } = await linking({ people, oidc: GROUPS });
  for (const [sub, code] of [
    ["none", "denied"],
    ["unset", "ungrouped"],
  ] as const) {
    expect(linkResult(await link(sub))[2]).toBe(code);
    expect([identities(), role()]).toEqual([[], "owner"]);
    expect(unwrap(getSession(db, tab.session()))?.user.name).toBe("elias");
  }
  // The only owner stays one.
  expect(linkResult(await link("crew"))[2]).toBe("ok");
  expect(role()).toBe("owner");
  expect(logged("last owner kept")).toHaveLength(1);

  const second = await linking({ people, oidc: GROUPS });
  unwrap(createUser(second.db, { name: "other", role: "owner", passwordHash: HASH }));
  expect(linkResult(await second.link("crew"))[2]).toBe("ok");
  expect(second.role()).toBe("manager");
  // From then on a group's, so no claim means no group left.
  second.idp.twist({ claims: without("groups"), userinfo: without("groups") });
  expect(errorOf(await second.browser().signIn("crew"))).toBe("denied");
  expect(unwrap(getUser(second.db, second.elias.id))).toMatchObject({ role: "manager", active: false });
});

test("linking never raises a role: whoever is at the provider then may not be who asked", async () => {
  for (const [from, sub, code] of [
    ["viewer", "admin", "raise"],
    ["viewer", "crew", "raise"],
    ["manager", "admin", "raise"],
    ["manager", "crew", "ok"],
    ["viewer", "family", "ok"],
  ] as const) {
    const people = [
      { sub: "admin", groups: ["/admin"] },
      { sub: "crew", groups: ["crew"] },
      { sub: "family", groups: ["family"] },
    ];
    const { db, elias, link, role, identities } = await linking({ people, oidc: GROUPS });
    unwrap(createUser(db, { name: "boss", role: "owner", passwordHash: HASH }));
    unwrap(updateUser(db, elias.id, { role: from }));
    expect([from, sub, linkResult(await link(sub))[2]]).toEqual([from, sub, code]);
    expect([role(), identities().length]).toEqual([from, code === "ok" ? 1 : 0]);
  }
});

test("linking: groups may lower the role of a linked account or shut it out later, never raise it", async () => {
  // a: linked while no groups were set, which were turned on after that.
  const people: Person[] = [{ sub: "ines", preferred_username: "ines", groups: ["/admin"] }];
  const plain = await linking({ people });
  unwrap(createUser(plain.db, { name: "boss", role: "owner", passwordHash: HASH }));
  unwrap(updateUser(plain.db, plain.elias.id, { role: "viewer" }));
  expect(linkResult(await plain.link("ines"))[2]).toBe("ok");
  const later = rig({ people, oidc: GROUPS, db: plain.db, idp: plain.idp });
  const tab = later.browser();
  expect(errorOf(await tab.signIn("ines"))).toBe("signed in, at /");
  expect(unwrap(getSession(plain.db, tab.session()))?.user).toMatchObject({ name: "elias", role: "viewer" });
  expect(plain.role()).toBe("viewer");

  // b: linked by the rules, and the person at the provider rose after that.
  const rising: Person[] = [{ sub: "ines", groups: ["family"] }];
  const { db, elias, link, role, browser } = await linking({ people: rising, oidc: GROUPS });
  unwrap(createUser(db, { name: "boss", role: "owner", passwordHash: HASH }));
  unwrap(updateUser(db, elias.id, { role: "viewer" }));
  expect(linkResult(await link("ines"))[2]).toBe("ok");
  const signs = async (...groups: string[]) => {
    rising.splice(0, 1, { sub: "ines", groups });
    return [errorOf(await browser().signIn("ines")), role()];
  };
  const inside = "signed in, at /";
  expect(await signs("/admin")).toEqual([inside, "viewer"]);
  // What an owner gave stands as far as the groups go.
  unwrap(updateUser(db, elias.id, { role: "manager" }));
  expect(await signs("/admin")).toEqual([inside, "manager"]);
  expect(await signs("family")).toEqual([inside, "viewer"]);
  expect(await signs("crew")).toEqual([inside, "viewer"]);
  expect(await signs()).toEqual(["denied", "viewer"]);
});

test("linking: one asked for before a new password is over, also where that person signs in again", async () => {
  const { tab, ask, idp, enter, identities, db, elias } = await linking();
  const callback = await idp.approve((await ask()).url ?? "", "u-1");
  unwrap(revokeUserAuth(db, elias.id));
  await enter();
  expect(linkResult(await tab.go(callback))[2]).toBe("expired");
  expect(identities()).toEqual([]);
});

test("linking: wrong passwords count for the address as well as for the name", async () => {
  const r = await linking();
  for (const n of [1, 2, 3]) {
    unwrap(createUser(r.db, { name: `user-${n}`, role: "viewer", passwordHash: HASH }));
    const at = r.browser();
    await r.enter(at, `user-${n}`);
    for (let i = 0; i < 10; i++) expect((await r.ask("wrong", at)).status).toBe(403);
  }
  expect(await r.ask()).toMatchObject({ status: 429 });
}, 30_000);

test("unlinking: a token of somebody else's in the browser does not keep their sign-in, or lose it", async () => {
  const { link, post, browser, origin, db, enter } = await linking();
  await link();
  const here = browser();
  await here.signIn("u-1");
  const other = browser();
  await other.signIn("u-3", authorize(origin));
  const code = locationOf(await other.go(authorize(origin))).searchParams.get("code") ?? "";
  const fields = {
    grant_type: "authorization_code",
    code,
    redirect_uri: `${origin}/callback`,
    code_verifier: verifier,
  };
  await other.go("/oauth/token", { method: "POST", body: new URLSearchParams({ client_id: "skoop-web", ...fields }) });
  const theirs = other.jar.get("skoop_at");
  if (theirs) here.jar.set("skoop_at", theirs);
  expect((await post("/oauth/oidc/unlink", { password: PASSWORD }, here)).status).toBe(204);
  // Omar's still knows where it came from.
  expect(db.$client.query("SELECT issuer IS NOT NULL AS known FROM oauth_tokens").all()).toEqual([{ known: 1 }]);
  await enter();
});

test("unlinking: with the password, ends what came from the provider except this browser, and keeps the role", async () => {
  const { tab, link, post, browser, db, identities, role, origin } = await linking();
  await link();
  const phone = browser();
  await phone.signIn("u-1");
  const here = browser();
  await here.signIn("u-1", authorize(origin));
  const redeem = async (at: typeof tab) => {
    const code = locationOf(await at.go(authorize(origin))).searchParams.get("code") ?? "";
    const fields = { grant_type: "authorization_code", code, redirect_uri: `${origin}/callback` };
    const body = new URLSearchParams({ client_id: "skoop-web", code_verifier: verifier, ...fields });
    expect((await at.go("/oauth/token", { method: "POST", body })).status).toBe(200);
  };
  const refreshes = async (at: typeof tab) => {
    const body = new URLSearchParams({ client_id: "skoop-web", grant_type: "refresh_token" });
    return (await at.go("/oauth/token", { method: "POST", body })).status;
  };
  await redeem(phone);
  await redeem(here);
  await redeem(tab);
  expect((await post("/oauth/oidc/unlink", { password: "wrong" }, here)).status).toBe(403);
  expect(identities()).toHaveLength(1);

  expect((await post("/oauth/oidc/unlink", { password: PASSWORD }, here)).status).toBe(204);
  expect([identities(), role()]).toEqual([[], "owner"]);
  const alive = (at: typeof tab) => unwrap(getSession(db, at.session()))?.user.name;
  expect([alive(tab), alive(here), alive(phone)]).toEqual(["elias", "elias", undefined]);
  expect([await refreshes(tab), await refreshes(here), await refreshes(phone)]).toEqual([200, 200, 400]);
  // The provider has no more say in the one that stayed.
  expect(db.$client.query("SELECT issuer FROM sessions UNION SELECT issuer FROM oauth_tokens").all()).toEqual([
    { issuer: null },
  ]);
  expect(logged("unlinked")).toMatchObject([{ "user.name": "elias" }]);
  // Who signs in there now is someone new.
  await browser().signIn("u-1");
  expect(identities()).toHaveLength(1);
});

test("unlinking: not without a password to get in with, and not from another site", async () => {
  const { browser, post, identities, tab } = await linking();
  const lena = browser();
  await lena.signIn("u-2");
  expect(await (await post("/oauth/oidc/unlink", {}, lena)).json()).toMatchObject({ code: "only_way_in" });
  expect((await post("/oauth/oidc/unlink", { password: PASSWORD }, browser("cross-site"))).status).toBe(403);
  expect((await post("/oauth/oidc/unlink", { password: PASSWORD }, browser())).status).toBe(401);
  // Nothing to unlink is no failure.
  expect((await post("/oauth/oidc/unlink", { password: PASSWORD }, tab)).status).toBe(204);
  expect(identities()).toHaveLength(1);
});

test("linking on plain http, or without a provider, is not offered", async () => {
  const { post } = await linking();
  const lan = rig({ headers: { host: "skoop.lan:5700" } });
  const res = await lan.browser().go("/oauth/oidc/link", { method: "POST", body: "{}" });
  expect([res.status, (await res.json()).code]).toEqual([403, "insecure"]);
  expect((await post("/oauth/oidc/link", { password: PASSWORD })).status).toBe(200);
});

// ---- where it goes on to --------------------------------------------------------

const CONTINUE = "/oauth/authorize?response_type=code&client_id=skoop-web&state=a%26b";
test("return: only this server's /oauth/authorize, checked at both ends", async () => {
  const { browser, origin, idp } = rig();
  const lands = async (back: string) => (await browser().signIn("u-1", back)).headers.get("location");
  expect(await lands(CONTINUE)).toBe(CONTINUE);
  expect(await lands(`${origin}${CONTINUE}`)).toBe(CONTINUE);
  for (const bad of [
    "",
    "/",
    "//evil.example/oauth/authorize",
    "/\\evil.example/oauth/authorize",
    "https://evil.example/oauth/authorize",
    "/oauth/authorize/../logout",
    "/oauth/authorize/x",
    "/oauth/authorizes",
    "javascript:alert(1)",
    `${CONTINUE}&${"x".repeat(5000)}`,
  ])
    expect([bad, await lands(bad)]).toEqual([bad, "/"]);

  const down = rig();
  down.idp.twist({ respond: () => new Response("", { status: 503 }) });
  const refusedAt = await down.browser().go("/oauth/oidc/start?return=https://evil.example/oauth/authorize");
  expect(refusedAt.headers.get("location")).toBe("/login?error=unavailable");

  // The cookie is the browser's to edit, which breaks its seal.
  const tab = browser();
  const to = await tab.start(CONTINUE);
  const [name = ""] = tab.pending();
  tab.jar.set(name, rewritten(tab.jar.get(name), { back: "https://evil.example/" }));
  const res = await tab.go(await idp.approve(to.href, "u-1"));
  expect(res.headers.get("location")).toBe("/login?error=expired");
});

test("an error keeps where the sign-in was headed, so a password can go on from there", async () => {
  const { browser, idp } = rig();
  idp.twist({ claims: (c) => ({ ...c, nonce: "other" }) });
  const to = locationOf(await browser().signIn("u-1", CONTINUE));
  expect([to.pathname, to.searchParams.get("error"), to.searchParams.get("return")]).toEqual([
    "/login",
    "failed",
    CONTINUE,
  ]);
});

// ---- the authorization request ----------------------------------------------------

test("the request: code flow, S256, fresh state and nonce, openid always, offline_access never", async () => {
  const { browser, origin, idp } = rig({ oidc: { scopes: ["groups", "offline_access"] } });
  const tab = browser();
  const [a, b] = [await tab.start(), await tab.start()];
  expect(a.origin + a.pathname).toBe(`${idp.issuer}/authorize`);
  expect(Object.fromEntries(a.searchParams)).toEqual({
    response_type: "code",
    client_id: "skoop",
    redirect_uri: `${origin}/oauth/oidc/callback`,
    scope: "openid groups",
    state: expect.stringMatching(/^[\w-]{43}$/),
    nonce: expect.stringMatching(/^[\w-]{43}$/),
    code_challenge: expect.stringMatching(/^[\w-]{43}$/),
    code_challenge_method: "S256",
  });
  for (const k of ["state", "nonce", "code_challenge"]) expect(a.searchParams.get(k)).not.toBe(b.searchParams.get(k));
  // The verifier stays in the cookie, which scripts and other sites cannot reach.
  const cookies = [...tab.jar.values()];
  expect(cookies).toHaveLength(2);
  for (const c of cookies)
    expect(c).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/oauth/oidc", maxAge: 600, secure: false });

  const plain = rig();
  expect((await plain.browser().start()).searchParams.get("scope")).toBe("openid profile");
});

test("the provider's own query is kept, and PKCE is sent to one that does not announce it", async () => {
  const { browser, idp } = rig();
  idp.twist({
    metadata: ({ code_challenge_methods_supported: _, ...m }) => ({
      ...m,
      authorization_endpoint: `${idp.issuer}/authorize?tenant=1`,
    }),
  });
  const to = await browser().start();
  expect(to.searchParams.get("tenant")).toBe("1");
  expect(to.searchParams.get("code_challenge_method")).toBe("S256");
});

test("behind a proxy the redirect address is the public https one, the same in both requests", async () => {
  const { browser, calls, db } = rig({
    daemon: { origins: ["https://skoop.example.com"] },
    headers: { "x-forwarded-host": "skoop.example.com", "x-forwarded-proto": "https" },
  });
  const tab = browser();
  await tab.signIn();
  const uri = "https://skoop.example.com/oauth/oidc/callback";
  expect(calls("token")[0]?.body.get("redirect_uri")).toBe(uri);
  expect(unwrap(getSession(db, tab.session()))?.user.name).toBe("lena");
  expect((await tab.start()).searchParams.get("redirect_uri")).toBe(uri);
  expect([...tab.jar.values()].every((c) => c.secure)).toBe(true);
});

test("Skoop on plain http: refused at start and callback, unless allow_http, which warns at every start", async () => {
  const lan = { host: "skoop.lan:5700" };
  const strict = rig({ headers: lan });
  const tab = strict.browser();
  expect(errorOf(await tab.go("/oauth/oidc/start"))).toBe("insecure");
  expect(errorOf(await tab.go("/oauth/oidc/callback?state=x&code=y"))).toBe("insecure");
  expect(strict.idp.requests).toEqual([]);
  expect(logged("login refused")).toMatchObject([
    { level: "warn", why: expect.stringContaining("https") },
    { level: "warn", why: expect.stringContaining("https") },
  ]);

  const loose = rig({ headers: lan, oidc: { allow_http: true } });
  expect(lines.filter((l) => l.includes("allow_http") && l.includes('"warn"'))).toHaveLength(1);
  expect(errorOf(await loose.browser().signIn())).toBe("signed in, at /");
});

// ---- the browser's side of an attempt ------------------------------------------------

test("a callback without this browser's own state is refused and asks the provider nothing", async () => {
  const { browser, idp, calls, names } = rig();
  const victim = browser();
  const attacker = browser();
  const callback = await idp.approve((await attacker.start()).href, "u-2");
  expect(errorOf(await victim.go(callback))).toBe("expired");
  await victim.start();
  expect(errorOf(await victim.go(callback))).toBe("expired");
  expect(errorOf(await victim.go("/oauth/oidc/callback?code=x"))).toBe("expired");
  expect(errorOf(await victim.go("/oauth/oidc/callback?code=x&state=%3Bevil"))).toBe("expired");
  // Its own attempt is still good.
  expect(victim.pending()).toHaveLength(1);
  expect([calls("token"), names()]).toEqual([[], []]);
});

test("a code from another attempt is refused: PKCE and nonce tie it to the one that asked", async () => {
  const { browser, idp, names } = rig();
  const attacker = browser();
  const stolen = new URL(await idp.approve((await attacker.start()).href, "u-2")).searchParams.get("code") ?? "";
  const victim = browser();
  const own = new URL(await idp.approve((await victim.start()).href, "u-1"));
  own.searchParams.set("code", stolen);
  expect(errorOf(await victim.go(own.href))).toBe("failed");
  expect(names()).toEqual([]);
});

test("a state is good for one callback, and a code is sent once, even with the cookie kept", async () => {
  const { browser, idp, calls } = rig();
  const tab = browser();
  const callback = await idp.approve((await tab.start()).href, "u-1");
  const kept = new Map(tab.jar);
  expect(errorOf(await tab.go(callback))).toBe("signed in, at /");
  expect(errorOf(await tab.go(callback))).toBe("expired");
  for (const [k, c] of kept) tab.jar.set(k, c);
  expect(errorOf(await tab.go(callback))).toBe("expired");
  expect(calls("token")).toHaveLength(1);
});

test("an attempt older than ten minutes is over, whatever the cookie's age says", async () => {
  const { browser, idp } = rig();
  const tab = browser();
  const callback = await idp.approve((await tab.start()).href, "u-1");
  setSystemTime(Date.now() + 11 * 60_000);
  expect(errorOf(await tab.go(callback))).toBe("expired");
  expect(tab.pending()).toEqual([]);
});

test("two tabs each finish their own sign-in; only the last three attempts are kept", async () => {
  const { browser, idp } = rig();
  const tab = browser();
  const first = await tab.start(CONTINUE);
  const second = await tab.start();
  expect((await tab.go(await idp.approve(first.href, "u-1"))).headers.get("location")).toBe(CONTINUE);
  expect((await tab.go(await idp.approve(second.href, "u-1"))).headers.get("location")).toBe("/");

  // The longest they can be, so that together they still fit a request's headers.
  const long = `${CONTINUE}&${"x".repeat(1300)}`;
  const many: URL[] = [];
  for (const at of [1, 2, 3, 4]) {
    setSystemTime(Date.now() + at);
    many.push(await tab.start(long));
  }
  expect(tab.pending()).toHaveLength(3);
  expect(errorOf(await tab.go(await idp.approve(many[0]?.href ?? "", "u-1")))).toBe("expired");
  expect((await tab.start(`/oauth/authorize?${"\\".repeat(1300)}`)).pathname).toBe("/oidc/authorize");
  expect(Math.max(...[...tab.jar.values()].map((c) => c.value.length))).toBeLessThanOrEqual(2200);
  many.shift();
  expect(errorOf(await tab.go(await idp.approve(many[1]?.href ?? "", "u-1")))).toBe("signed in, at /oauth/authorize");
});

test("a changed cookie is refused, whatever was changed, and asks the provider nothing", async () => {
  const { browser, idp, names, calls } = rig();
  for (const change of [
    { state: "e".repeat(43) },
    { nonce: "e".repeat(43) },
    { verifier: "e".repeat(43) },
    { at: Date.now() + 1000 },
    { link: 1 },
  ]) {
    const tab = browser();
    const callback = await idp.approve((await tab.start()).href, "u-1");
    const [name = ""] = tab.pending();
    tab.jar.set(name, rewritten(tab.jar.get(name), change));
    expect([change, errorOf(await tab.go(callback))]).toEqual([change, "expired"]);
    expect(tab.pending()).toEqual([]);
  }
  expect([names(), calls("token")]).toEqual([[], []]);
});

test("thirty refused answers lock the address out of the provider's sign-in, not out of the password's", async () => {
  const { browser, db, idp, calls } = rig();
  unwrap(createUser(db, { name: "elias", role: "owner", passwordHash: await hashPassword("correct horse") }));
  const tab = browser();
  idp.twist({ claims: (c) => ({ ...c, nonce: "other" }) });
  for (let i = 0; i < 30; i++) expect(errorOf(await tab.signIn())).toBe("failed");
  expect(errorOf(await tab.go("/oauth/oidc/start"))).toBe("throttled");
  expect(errorOf(await tab.go("/oauth/oidc/callback?state=x&code=y"))).toBe("throttled");
  expect(calls("token")).toHaveLength(30);
  const body = JSON.stringify({ name: "elias", password: "correct horse" });
  expect((await tab.go("/oauth/login", { method: "POST", body })).status).toBe(200);
});

test("callbacks nobody asked for lock nobody out, and stop filling the log", async () => {
  const { browser } = rig();
  const tab = browser();
  for (let i = 0; i < 40; i++) expect(errorOf(await tab.go("/oauth/oidc/callback"))).toBe("expired");
  expect(logged("login refused").filter((l) => l.level === "warn")).toHaveLength(30);
  expect(errorOf(await tab.signIn())).toBe("signed in, at /");
});

test("a throttled callback clears its cookie too, and keeps where it was headed", async () => {
  const { browser, idp } = rig();
  const tab = browser();
  const callback = await idp.approve((await tab.start(CONTINUE)).href, "u-1");
  const other = browser();
  idp.twist({ claims: (c) => ({ ...c, nonce: "other" }) });
  for (let i = 0; i < 30; i++) await other.signIn();
  const res = await tab.go(callback);
  expect([errorOf(res), locationOf(res).searchParams.get("return"), tab.pending()]).toEqual([
    "throttled",
    CONTINUE,
    [],
  ]);
});

test("a request without a Host, or beside a cookie of an odd name, is answered like any other", async () => {
  const { browser, origin } = rig();
  const answer = Promise.withResolvers<string>();
  await Bun.connect({
    hostname: "localhost",
    port: Number(new URL(origin).port),
    socket: {
      open: (socket) => void socket.write("GET /oauth/oidc/callback HTTP/1.0\r\n\r\n"),
      data: (_, bytes) => answer.resolve(bytes.toString()),
    },
  });
  expect(await answer.promise).toContain("/login?error=expired");
  const tab = browser();
  for (const _ of [1, 2, 3]) await tab.start();
  const cookie = [...[...tab.jar].map(([k, c]) => `${k}=${c.value}`), "skoop_oidc_a b=x"].join("; ");
  const res = await fetch(`${origin}/oauth/oidc/start`, { redirect: "manual", headers: { cookie } });
  expect([res.status, locationOf(res).pathname]).toEqual([302, "/oidc/authorize"]);
});

test("a planted cookie whose seal is not ASCII is no attempt, not an error", async () => {
  const { browser, origin, idp } = rig();
  const tab = browser();
  const callback = await idp.approve((await tab.start()).href, "u-1");
  const [name = ""] = tab.pending();
  // As many characters as a real seal has, and more bytes.
  const cookie = `${name}=e30.${encodeURIComponent("é".repeat(43))}`;
  const ask = (path: string) => fetch(`${origin}${path}`, { redirect: "manual", headers: { cookie } });
  const [start, back] = [await ask("/oauth/oidc/start"), await ask(callback.slice(origin.length))];
  expect([start.status, locationOf(start).pathname]).toEqual([302, "/oidc/authorize"]);
  expect(errorOf(back)).toBe("expired");
});

test("a sign-in that cannot be stored ends on the login page, its cookie cleared", async () => {
  const { browser, db } = rig();
  const tab = browser();
  await tab.start();
  db.$client.run("DROP TABLE identities");
  expect(errorOf(await tab.signIn("u-1", CONTINUE))).toBe("failed");
  expect([tab.session(), tab.pending().length]).toEqual(["", 1]);
});

test("the client secret is kept out of every log line, whoever writes it", () => {
  const { idp } = rig();
  log.info("probe", { said: `it is ${idp.clientSecret}` });
  expect(logged("probe")).toEqual([{ level: "info", msg: "probe", said: "it is <redacted>" }]);
});

test("successful sign-ins never add up to a lock", async () => {
  const { browser } = rig();
  const tab = browser();
  for (let i = 0; i < 31; i++) expect(errorOf(await tab.signIn())).toBe("signed in, at /");
});

// ---- what the provider answers ---------------------------------------------------------

const now = () => Math.floor(Date.now() / 1000);
const answered = (fields: Record<string, string>) => (q: URLSearchParams) =>
  new URLSearchParams({ ...Object.fromEntries(q), ...fields });
const without = (name: string) => (x: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(x).filter(([k]) => k !== name));
const part = (i: number, f: (s: string) => string) => (jwt: string) =>
  jwt
    .split(".")
    .map((p, n) => (n === i ? f(p) : p))
    .join(".");
const listing = (...algs: string[]) => ({
  metadata: (m: Record<string, unknown>) => ({ ...m, id_token_signing_alg_values_supported: algs }),
});
const REFUSED: [string, Twist, string, RegExp][] = [
  // The authorization response.
  [
    "iss in the answer is another's",
    { answer: answered({ iss: "https://evil.example" }) },
    "failed",
    /unexpected "iss".* response parameter/,
  ],
  [
    "iss is announced but missing",
    { answer: (q) => new URLSearchParams([...q].filter(([k]) => k !== "iss")) },
    "failed",
    /"iss".* missing/,
  ],
  [
    "an error answer from another iss",
    { answer: answered({ iss: "https://evil", error: "access_denied" }) },
    "failed",
    /unexpected "iss".* response parameter/,
  ],
  [
    "state comes twice",
    { answer: (q) => new URLSearchParams([...q, ["state", "x"]]) },
    "failed",
    /"state".* only once/,
  ],
  [
    "no code",
    { answer: (q) => new URLSearchParams([...q].filter(([k]) => k !== "code")) },
    "failed",
    /no authorization code/,
  ],
  ["the person said no", { answer: answered({ error: "access_denied" }) }, "denied", /access_denied/],
  [
    "the provider has trouble",
    { answer: answered({ error: "temporarily_unavailable" }) },
    "unavailable",
    /temporarily_unavailable/,
  ],
  ["any other error", { answer: answered({ error: "invalid_scope" }) }, "failed", /invalid_scope/],
  // The token response.
  ["no ID token", { idToken: () => undefined }, "failed", /"id_token"/],
  ["an unknown token type", { tokens: (b) => ({ ...b, token_type: "mac" }) }, "failed", /token_type/],
  ["not JSON", { respond: (e) => (e === "token" ? new Response("<h1>hi</h1>") : undefined) }, "failed", /content-type/],
  [
    "a redirect from the token endpoint",
    { respond: (e) => (e === "token" ? Response.redirect("https://evil.example/", 307) : undefined) },
    "failed",
    /HTTP response status/,
  ],
  // The ID token's claims.
  ["iss is another's", { claims: (c) => ({ ...c, iss: "https://evil.example" }) }, "failed", /JWT "iss"/],
  ["iss has a slash added", { claims: (c) => ({ ...c, iss: `${String(c.iss)}/` }) }, "failed", /JWT "iss"/],
  ["aud is another's", { claims: (c) => ({ ...c, aud: "someone-else" }) }, "failed", /JWT "aud"/],
  [
    "aud holds us and another, azp ours",
    { claims: (c) => ({ ...c, aud: ["skoop", "other"], azp: "skoop" }) },
    "failed",
    /other clients/,
  ],
  ["aud is missing", { claims: without("aud") }, "failed", /"aud".* missing/],
  ["exp has passed", { claims: (c) => ({ ...c, exp: now() - 60 }) }, "failed", /expiration is past/],
  ["exp is missing", { claims: without("exp") }, "failed", /"exp".* missing/],
  ["nbf is in an hour", { claims: (c) => ({ ...c, nbf: now() + 3600 }) }, "failed", /"nbf"/],
  ["nonce is missing", { claims: without("nonce") }, "failed", /"nonce".* missing/],
  ["nonce is another's", { claims: (c) => ({ ...c, nonce: "other" }) }, "failed", /"nonce" claim value/],
  ["sub is empty", { claims: (c) => ({ ...c, sub: "" }) }, "failed", /1 to 255/],
  ["sub is 256 characters", { claims: (c) => ({ ...c, sub: "s".repeat(256) }) }, "failed", /1 to 255/],
  ["sub is not ASCII", { claims: (c) => ({ ...c, sub: "lénà" }) }, "failed", /1 to 255/],
  ["sid is longer than any session's id", { claims: (c) => ({ ...c, sid: "s".repeat(256) }) }, "failed", /sid/],
  ["sub is missing", { claims: without("sub") }, "failed", /"sub".* missing/],
  [
    "a logout token",
    {
      header: (h) => ({ ...h, typ: "logout+jwt" }),
      claims: (c) => ({
        ...without("nonce")(c),
        events: { "http://schemas.openid.net/event/backchannel-logout": {} },
      }),
    },
    "failed",
    /"nonce".* missing/,
  ],
  // Its signature and form.
  ["signed with another key", { key: "stranger" }, "failed", /signature verification/],
  ["the signature is cut off", { idToken: part(2, () => "") }, "failed", /signature verification/],
  ["alg none", { header: (h) => ({ ...h, alg: "none" }), idToken: part(2, () => "") }, "failed", /"alg"/],
  [
    "alg none, which the metadata lists",
    { ...listing("RS256", "none"), header: (h) => ({ ...h, alg: "none" }), idToken: part(2, () => "") },
    "failed",
    /unsupported JWS "alg"/,
  ],
  [
    "alg HS256, which the metadata lists",
    { ...listing("HS256"), header: (h) => ({ ...h, alg: "HS256" }) },
    "failed",
    /unsupported JWS alg/,
  ],
  ["an unknown kid", { header: (h) => ({ ...h, kid: "nope" }) }, "failed", /no applicable keys/],
  ["a crit header", { header: (h) => ({ ...h, crit: ["exp"] }) }, "failed", /"crit"/],
  ["broken base64", { idToken: part(1, () => "%%%") }, "failed", /parse JWT Payload/],
  [
    "broken JSON",
    { idToken: part(1, () => Buffer.from("{nope").toString("base64url")) },
    "failed",
    /parse JWT Payload/,
  ],
  ["encrypted, which nobody agreed on", { idToken: (jwt) => `${jwt}.x.y` }, "failed", /JWE/],
  // Everything else it is asked.
  [
    "the keys are down",
    { respond: (e) => (e === "jwks" ? new Response("", { status: 503 }) : undefined) },
    "unavailable",
    /HTTP 503/,
  ],
  [
    "UserInfo is about someone else",
    {
      claims: without("preferred_username"),
      userinfo: (c) => ({ ...c, sub: "u-3", groups: ["admin"] }),
    },
    "failed",
    /"sub" property/,
  ],
  [
    "UserInfo is a JWT signed with another key",
    {
      claims: without("preferred_username"),
      userinfoKey: "stranger",
    },
    "failed",
    /signature verification/,
  ],
];
test.each(REFUSED)("refused: %s", async (_, twist, code, why) => {
  const { browser, idp, names } = rig();
  idp.twist(twist);
  const tab = browser();
  const to = await tab.start();
  const res = await tab.go(await idp.approve(to.href, "u-1"));
  // Away from the address holding the code, to our own page, with a code and nothing of the provider's.
  expect([res.status, res.headers.get("location")]).toEqual([302, `/login?error=${code}`]);
  expect(await res.text()).toBe("");
  expect([tab.session(), tab.pending(), names()]).toEqual(["", [], []]);
  expect(logged("login refused")).toMatchObject([
    { level: "warn", issuer: idp.issuer, why: expect.stringMatching(why) },
  ]);
});

test("the provider's own words never reach the page or the log", async () => {
  const { browser, idp } = rig();
  const words = "<script>alert(1)</script>";
  idp.twist({ answer: answered({ error: "invalid_scope", error_description: words, error_uri: "https://evil" }) });
  const res = await browser().signIn();
  expect(res.headers.get("location")).toBe("/login?error=failed");
  idp.twist({
    respond: (e) =>
      e === "token" ? Response.json({ error: words, error_description: words }, { status: 400 }) : undefined,
  });
  expect((await browser().signIn()).headers.get("location")).toBe("/login?error=failed");
  expect(lines.filter((l) => l.includes("alert(1)") || l.includes("https://evil"))).toEqual([]);
});

const ACCEPTED: [string, Twist][] = [
  [
    "claims, fields and parameters Skoop does not know",
    {
      claims: (c) => ({ ...c, acr: "x", "https://example.com/claim": { a: 1 } }),
      tokens: (b) => ({ ...b, refresh_token: "unasked", extra: [1] }),
      answer: answered({ session_state: "abc" }),
    },
  ],
  ["aud as a list of only us", { claims: (c) => ({ ...c, aud: ["skoop"] }) }],
  ["a clock half a minute off", { claims: (c) => ({ ...c, exp: now() - 20, nbf: now() + 20 }) }],
  ["sub at 255 characters", { claims: (c) => ({ ...c, sub: "s".repeat(255) }) }],
  [
    "jku and x5u, which are not followed",
    { header: (h) => ({ ...h, jku: "http://127.0.0.1:1/", x5u: "http://127.0.0.1:1/" }) },
  ],
  [
    "iss that nobody announced, when it is right",
    {
      metadata: (m) => ({ ...m, authorization_response_iss_parameter_supported: undefined }),
    },
  ],
];
test.each(ACCEPTED)("accepted: %s", async (_, twist) => {
  const { browser, idp } = rig();
  idp.twist(twist);
  expect(errorOf(await browser().signIn())).toBe("signed in, at /");
  expect(lines.filter((l) => l.includes("127.0.0.1:1"))).toEqual([]);
});

test("sub is taken as it is: case matters", async () => {
  const people = ["Abc", "abc"].map((sub) => ({ sub, preferred_username: "abc" }));
  const { browser, names } = rig({ people });
  await browser().signIn("Abc");
  await browser().signIn("abc");
  await browser().signIn("Abc");
  expect(names().toSorted()).toEqual(["abc", "abc2"]);
});

test("algorithms: ES256 only when the metadata lists it, RS256 when it lists none", async () => {
  const { browser, idp } = rig();
  await idp.rotate("ES256");
  expect(errorOf(await browser().signIn())).toBe("failed");
  const listed = rig();
  await listed.idp.rotate("ES256");
  listed.idp.twist(listing("ES256"));
  expect(errorOf(await listed.browser().signIn())).toBe("signed in, at /");
  const silent = rig();
  silent.idp.twist({ metadata: without("id_token_signing_alg_values_supported") });
  expect(errorOf(await silent.browser().signIn())).toBe("signed in, at /");
});

test("keys: an unknown one has them fetched again, but not within a minute of the last time", async () => {
  const { browser, idp, calls } = rig();
  const tab = browser();
  await tab.signIn();
  await idp.rotate();
  expect(errorOf(await tab.signIn())).toBe("failed");
  expect(calls("jwks")).toHaveLength(1);
  setSystemTime(Date.now() + 61_000);
  expect(errorOf(await tab.signIn())).toBe("signed in, at /");
  expect(calls("jwks")).toHaveLength(2);
});

test("the client signs in with Basic, its secret form-encoded and nowhere else; the code goes in a POST", async () => {
  const { browser, idp, calls } = rig({ clientSecret: "s:e+c r%t/é" });
  expect(errorOf(await browser().signIn())).toBe("signed in, at /");
  const [asked] = calls("token");
  expect(asked?.method).toBe("POST");
  expect(asked?.headers.get("authorization")).toStartWith("Basic ");
  expect(asked?.body.has("client_secret")).toBe(false);
  expect([...(asked?.body.keys() ?? [])].toSorted()).toEqual(["code", "code_verifier", "grant_type", "redirect_uri"]);
  expect(asked?.url.search).toBe("");

  // Only a provider that says it takes nothing but the body gets it there.
  const only = rig();
  only.idp.twist({ metadata: (m) => ({ ...m, token_endpoint_auth_methods_supported: ["client_secret_post"] }) });
  expect(errorOf(await only.browser().signIn())).toBe("signed in, at /");
  expect(only.calls("token")[0]?.headers.has("authorization")).toBe(false);
  expect(idp.requests.filter((r) => r.url.href.includes("secret"))).toEqual([]);
});

test("a wrong client secret is called that in the log, whichever way the provider says it", async () => {
  // RFC 6749 §5.2: 401 with a challenge, which hides the answer from the library.
  const strict = rig({ oidc: { client_secret: "wrong" } });
  expect(errorOf(await strict.browser().signIn())).toBe("failed");
  const hint = "check auth.oidc.client_id and client_secret";
  expect(logged("login refused")).toMatchObject([{ why: `the provider answered invalid_client: ${hint}` }]);
  lines.splice(0);

  // Keycloak: no challenge, and another code.
  const lax = rig();
  lax.idp.twist({
    respond: (e) => (e === "token" ? Response.json({ error: "unauthorized_client" }, { status: 401 }) : undefined),
  });
  expect(errorOf(await lax.browser().signIn())).toBe("failed");
  expect(logged("login refused")).toMatchObject([{ why: `the provider answered unauthorized_client: ${hint}` }]);
});

test("a token endpoint in trouble gets the code once, no retry and no fallback from S256", async () => {
  for (const [status, code] of [
    [503, "unavailable"],
    [400, "failed"],
  ] as const) {
    const { browser, idp, calls } = rig();
    idp.twist({
      respond: (e) => (e === "token" ? Response.json({ error: "invalid_request" }, { status }) : undefined),
    });
    expect(errorOf(await browser().signIn())).toBe(code);
    expect(calls("token")).toHaveLength(1);
  }
});

test("a connection dropped while the code is on its way is not tried again", async () => {
  const { browser, idp } = rig();
  const asked: number[] = [];
  const dropping = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data: (socket) => {
        asked.push(1);
        socket.terminate();
      },
    },
  });
  stops.push(async () => dropping.stop(true));
  idp.twist({ metadata: (m) => ({ ...m, token_endpoint: `http://127.0.0.1:${dropping.port}/token` }) });
  expect(errorOf(await browser().signIn())).toBe("unavailable");
  expect(asked).toHaveLength(1);
});

test("UserInfo is asked only for a missing name, after the ID token passed, with the token in a header", async () => {
  const plain = rig();
  await plain.browser().signIn();
  expect(plain.calls("userinfo")).toEqual([]);

  for (const userinfoKey of [undefined, "published"] as const) {
    const { browser, idp, calls, names } = rig();
    idp.twist({ claims: without("preferred_username"), userinfoKey });
    await browser().signIn();
    expect(names()).toEqual(["lena"]);
    const [asked] = calls("userinfo");
    expect([asked?.method, asked?.url.search]).toEqual(["GET", ""]);
    expect(asked?.headers.get("authorization")).toStartWith("Bearer ");
  }

  const { browser, idp, calls } = rig();
  idp.twist({ claims: (c) => ({ ...without("preferred_username")(c), nonce: "other" }) });
  await browser().signIn();
  expect(calls("userinfo")).toEqual([]);
});

// ---- discovery -------------------------------------------------------------------------

test("discovery: read at first use, once for many, kept for an hour, read again after a failure", async () => {
  const { browser, idp, calls } = rig();
  expect(idp.requests).toEqual([]);
  idp.twist({ respond: (e) => (e === "discovery" ? new Response("", { status: 503 }) : undefined) });
  expect(errorOf(await browser().go("/oauth/oidc/start"))).toBe("unavailable");
  idp.twist({});
  await Promise.all([browser().start(), browser().start(), browser().start()]);
  expect(calls("discovery")).toHaveLength(2);
  expect(calls("discovery")[1]?.method).toBe("GET");
  setSystemTime(Date.now() + 61 * 60_000);
  await browser().start();
  expect(calls("discovery")).toHaveLength(3);
});

const BROKEN: [string, Twist][] = [
  ["404", { respond: () => new Response("no", { status: 404 }) }],
  ["HTML", { respond: () => new Response("<h1>hi</h1>", { headers: { "content-type": "text/html" } }) }],
  ["a redirect", { respond: () => Response.redirect("https://evil.example/", 302) }],
  ["another issuer", { metadata: (m) => ({ ...m, issuer: "https://evil.example" }) }],
  ["an issuer with a slash added", { metadata: (m) => ({ ...m, issuer: `${String(m.issuer)}/` }) }],
  [
    "an issuer that is only the same once normalised",
    {
      metadata: (m) => ({ ...m, issuer: String(m.issuer).replace("http:", "HTTP:") }),
    },
  ],
  ["no authorization endpoint", { metadata: without("authorization_endpoint") }],
  [
    "a plain-http authorization endpoint elsewhere",
    {
      metadata: (m) => ({ ...m, authorization_endpoint: "http://idp.example/authorize" }),
    },
  ],
];
test.each(BROKEN)("discovery answering %s: no redirect to the provider", async (_, twist) => {
  const { browser, idp } = rig();
  idp.twist(twist);
  const res = await browser().go("/oauth/oidc/start");
  expect(res.headers.get("location")).toBe("/login?error=unavailable");
  expect(logged("login refused")).toHaveLength(1);
});

test("an issuer that names itself otherwise is told in the log, as that is a setting to fix", async () => {
  const { browser, idp } = rig();
  idp.twist({ metadata: (m) => ({ ...m, issuer: `${String(m.issuer)}/` }) });
  await browser().go("/oauth/oidc/start");
  expect(logged("login refused")[0]?.why).toContain(`${idp.issuer}/`);
});

test("a token endpoint on plain http elsewhere is never sent the code", async () => {
  const { browser, idp } = rig();
  idp.twist({ metadata: (m) => ({ ...m, token_endpoint: "http://idp.example/token" }) });
  expect(errorOf(await browser().signIn())).toBe("unavailable");
  expect(logged("http.client").filter((l) => String(l.url).includes("idp.example"))).toEqual([]);
});

test("an issuer with a path, with and without a final slash", async () => {
  for (const path of ["/app/o/skoop", "/app/o/skoop/"]) {
    const { browser, calls } = rig({ path });
    expect(errorOf(await browser().signIn())).toBe("signed in, at /");
    expect(calls("discovery")[0]?.url.pathname).toBe("/app/o/skoop/.well-known/openid-configuration");
  }
});

test.skipIf(!Bun.which("openssl"))("a provider whose certificate nobody vouches for is refused", async () => {
  const [certFile, keyFile] = [join(root, "cert.pem"), join(root, "key.pem")];
  await Bun.$`openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost -addext subjectAltName=DNS:localhost -keyout ${keyFile} -out ${certFile}`.quiet();
  const seen: string[] = [];
  const srv = Bun.serve({
    port: 0,
    tls: { cert: Bun.file(certFile), key: Bun.file(keyFile) },
    fetch: (req) => {
      seen.push(req.url);
      return new Response();
    },
  });
  stops.push(() => srv.stop(true));
  const { browser } = rig({ oidc: { issuer: `https://localhost:${srv.port}` } });
  expect(errorOf(await browser().go("/oauth/oidc/start"))).toBe("unavailable");
  expect(seen).toEqual([]);
});

test("a provider that is down stops neither the start nor a password", async () => {
  const { browser, db, idp } = rig();
  unwrap(createUser(db, { name: "elias", role: "owner", passwordHash: await hashPassword("correct horse") }));
  await idp.stop();
  const tab = browser();
  const body = JSON.stringify({ name: "elias", password: "correct horse" });
  expect((await tab.go("/oauth/login", { method: "POST", body })).status).toBe(200);
  expect(idp.requests).toEqual([]);
  expect(errorOf(await tab.go("/oauth/oidc/start"))).toBe("unavailable");
});

// ---- the session it makes ------------------------------------------------------------------

const verifier = "v".repeat(43);
const authorize = (origin: string) =>
  `/oauth/authorize?${new URLSearchParams({
    response_type: "code",
    client_id: "skoop-web",
    redirect_uri: `${origin}/callback`,
    scope: "openid library:read",
    state: "s",
    code_challenge: digest(verifier),
    code_challenge_method: "S256",
  })}`;

test("issuer and sid go from the session to its codes and along every token of the family, not to a TV", async () => {
  const { browser, db, origin, idp } = rig();
  const tab = browser();
  // Straight on to where it was headed: a code for the web app.
  const next = await tab.signIn("u-1", authorize(origin));
  const code = locationOf(await tab.go(next.headers.get("location") ?? "")).searchParams.get("code") ?? "";
  const { sid } = unwrap(getSession(db, tab.session())) ?? {};
  expect(sid).toBeString();
  const provider = { issuer: idp.issuer, sid };
  const rows = (table: string) => db.$client.query(`SELECT issuer, sid FROM ${table} ORDER BY rowid`).all();
  expect([rows("sessions"), rows("oauth_codes")]).toEqual([[provider], [provider]]);

  const token = async (fields: Record<string, string>) => {
    const body = new URLSearchParams({ client_id: "skoop-web", ...fields });
    const res = await fetch(`${origin}/oauth/token`, { method: "POST", body });
    expect(res.status).toBe(200);
    const issued: { refresh_token: string } = await res.json();
    return issued.refresh_token;
  };
  const redeem = { code, redirect_uri: `${origin}/callback`, code_verifier: verifier };
  const first = await token({ grant_type: "authorization_code", ...redeem });
  const second = await token({ grant_type: "refresh_token", refresh_token: first });
  // The first row is pruned long before the family ends.
  db.$client.run("DELETE FROM oauth_tokens WHERE revoked_at IS NOT NULL");
  db.$client.run("DELETE FROM oauth_codes");
  await token({ grant_type: "refresh_token", refresh_token: second });
  expect(rows("oauth_tokens")).toEqual([provider, provider]);

  const asked = await fetch(`${origin}/oauth/device_authorization`, {
    method: "POST",
    body: new URLSearchParams({ client_id: "skoop-tv" }),
  });
  const tv: { user_code: string; device_code: string } = await asked.json();
  const decision = JSON.stringify({ code: tv.user_code, approve: true });
  expect((await tab.go("/oauth/device", { method: "POST", body: decision })).status).toBe(204);
  const grant = { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: tv.device_code };
  await token({ ...grant, client_id: "skoop-tv" });
  expect(rows("oauth_tokens").at(-1)).toEqual({ issuer: null, sid: null });
});

test("a code approved on the consent page names the provider session next to its resource", async () => {
  const { browser, db, origin, idp } = rig();
  const tab = browser();
  await tab.signIn();
  const registered = await fetch(`${origin}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ redirect_uris: ["http://127.0.0.1/cb"] }),
  });
  const { client_id }: { client_id: string } = await registered.json();
  const request = `?${new URLSearchParams({
    response_type: "code",
    client_id,
    redirect_uri: "http://127.0.0.1/cb",
    scope: "library:read",
    state: "s",
    resource: `${origin}/mcp`,
    code_challenge: digest(verifier),
    code_challenge_method: "S256",
  })}`;
  const body = JSON.stringify({ request, approve: true, scopes: ["library:read"] });
  expect((await tab.go("/oauth/consent", { method: "POST", body })).status).toBe(200);
  expect(db.$client.query("SELECT issuer, sid, resource FROM oauth_codes").all()).toEqual([
    { issuer: idp.issuer, sid: unwrap(getSession(db, tab.session()))?.sid ?? "", resource: `${origin}/mcp` },
  ]);
});

test("a password's session names no provider, and neither do its codes", async () => {
  const { browser, db, origin } = rig();
  unwrap(createUser(db, { name: "elias", role: "owner", passwordHash: await hashPassword("correct horse") }));
  const tab = browser();
  await tab.go("/oauth/login", { method: "POST", body: JSON.stringify({ name: "elias", password: "correct horse" }) });
  await tab.go(authorize(origin));
  for (const table of ["sessions", "oauth_codes"])
    expect(db.$client.query(`SELECT issuer, sid FROM ${table}`).all()).toEqual([{ issuer: null, sid: null }]);
});

test("auth_time is when the person signed in, not when the code was asked for", async () => {
  const { browser, origin } = rig();
  const tab = browser();
  const signedInAt = now();
  await tab.signIn();
  setSystemTime(Date.now() + 3600_000);
  const code = locationOf(await tab.go(authorize(origin))).searchParams.get("code") ?? "";
  const redeem = {
    grant_type: "authorization_code",
    code,
    redirect_uri: `${origin}/callback`,
    code_verifier: verifier,
  };
  const body = new URLSearchParams({ client_id: "skoop-web", ...redeem });
  const res = await fetch(`${origin}/oauth/token`, { method: "POST", body });
  const { id_token: jwt }: { id_token: string } = await res.json();
  const { auth_time: at } = JSON.parse(Buffer.from(jwt.split(".")[1] ?? "", "base64url").toString());
  expect(at - signedInAt).toBeLessThan(5);
});

// ---- signed out at the provider -----------------------------------------------------

const EVENT = "http://schemas.openid.net/event/backchannel-logout";
// Someone in the web app, on a TV and with a connected app, all from one browser's sign-in.
const everywhere = async (r: ReturnType<typeof rig>, sub = "u-1") => {
  const { db, origin, browser } = r;
  const tab = browser();
  await tab.signIn(sub);
  const session = unwrap(getSession(db, tab.session()));
  const tokens = (fields: Record<string, string>) =>
    fetch(`${origin}/oauth/token`, {
      method: "POST",
      body: new URLSearchParams({ client_id: "skoop-web", ...fields }),
    });
  const code = locationOf(await tab.go(authorize(origin))).searchParams.get("code") ?? "";
  const redeem = { redirect_uri: `${origin}/callback`, code_verifier: verifier };
  const web: { refresh_token: string } = await (
    await tokens({ grant_type: "authorization_code", code, ...redeem })
  ).json();
  const asked = await fetch(`${origin}/oauth/device_authorization`, {
    method: "POST",
    body: new URLSearchParams({ client_id: "skoop-tv" }),
  });
  const tv: { user_code: string; device_code: string } = await asked.json();
  await tab.go("/oauth/device", { method: "POST", body: JSON.stringify({ code: tv.user_code, approve: true }) });
  const grant = { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: tv.device_code };
  const box: { refresh_token: string } = await (await tokens({ ...grant, client_id: "skoop-tv" })).json();
  const refresh = async (client_id: string, refresh_token: string) => {
    const res = await tokens({ grant_type: "refresh_token", client_id, refresh_token });
    const next: { refresh_token?: string } = await res.json();
    return next.refresh_token;
  };
  const latest = { web: web.refresh_token, tv: box.refresh_token };
  // What of it still works: the browser's login session, the web app and the TV.
  const alive = async () => {
    const [app, screen] = [await refresh("skoop-web", latest.web), await refresh("skoop-tv", latest.tv)];
    Object.assign(latest, { web: app ?? latest.web, tv: screen ?? latest.tv });
    return [unwrap(getSession(db, tab.session())) !== undefined, app !== undefined, screen !== undefined];
  };
  return { tab, sid: session?.sid ?? "", id: session?.userId ?? 0, alive, redeem: tokens };
};
const logOut = (r: ReturnType<typeof rig>, token: string | undefined, init: RequestInit = {}) =>
  fetch(`${r.origin}/oauth/oidc/backchannel-logout`, {
    method: "POST",
    body: new URLSearchParams(token === undefined ? {} : { logout_token: token }),
    ...init,
  });

test("logout of one session ends that browser and the web app in it, not a TV nor another browser", async () => {
  const r = rig();
  const laptop = await everywhere(r);
  const phone = await everywhere(r);
  const res = await logOut(r, await r.idp.logoutToken({ sid: laptop.sid, sub: "u-1" }));
  expect([res.status, await res.text(), res.headers.get("cache-control")]).toEqual([200, "", "no-store"]);
  expect(await laptop.alive()).toEqual([false, false, true]);
  expect(await phone.alive()).toEqual([true, true, true]);
  expect(logged("signed out at the provider")).toMatchObject([
    { level: "info", issuer: r.idp.issuer, "user.name": "lena", sessions: 1, everywhere: false },
  ]);
  // By `sid` alone too.
  expect((await logOut(r, await r.idp.logoutToken({ sid: phone.sid }))).status).toBe(200);
  expect(await phone.alive()).toEqual([false, false, true]);
});

test("logout with only sub ends everything of that person, TVs included, and nobody else's", async () => {
  const r = rig();
  const lena = await everywhere(r);
  const omar = await everywhere(r, "u-3");
  expect((await logOut(r, await r.idp.logoutToken({ sub: "u-1" }))).status).toBe(200);
  expect(await lena.alive()).toEqual([false, false, false]);
  expect(await omar.alive()).toEqual([true, true, true]);
  // They may come straight back.
  await Bun.sleep(2);
  expect(errorOf(await lena.tab.signIn("u-1"))).toBe("signed in, at /");
});

test("logout leaves a connected app as it is with sid, and ends it with only sub", async () => {
  const r = rig();
  const { sid, id } = await everywhere(r);
  const app = () =>
    r.db.$client.query("SELECT count(*) n FROM oauth_tokens WHERE client_id = 'https://app.example/c'").get();
  r.db.$client.run(
    "INSERT INTO oauth_tokens (id, refresh_id, client_id, user_id, scope, code_id, issuer, sid, access_expires_at) VALUES ('a', 'ra', 'https://app.example/c', ?, 'watch', 'ca', ?, ?, 9999999999)",
    [id, r.idp.issuer, sid],
  );
  await logOut(r, await r.idp.logoutToken({ sid, sub: "u-1" }));
  expect(app()).toEqual({ n: 1 });
  await logOut(r, await r.idp.logoutToken({ sub: "u-1" }));
  expect(app()).toEqual({ n: 0 });
});

test("logout: nobody here by that sid or sub is done already, and never means everybody", async () => {
  const r = rig();
  const lena = await everywhere(r);
  for (const who of [
    { sid: "unknown", sub: "u-1" },
    { sid: "unknown" },
    { sub: "unknown" },
    // The session of one with the name of another: both must fit.
    { sid: lena.sid, sub: "u-3" },
    { sid: lena.sid, sub: "unknown" },
  ])
    expect([who, (await logOut(r, await r.idp.logoutToken(who))).status]).toEqual([who, 200]);
  expect(await lena.alive()).toEqual([true, true, true]);
  expect(logged("signed out at the provider").every((l) => l.sessions === 0)).toBe(true);
});

const claim = (change: Record<string, unknown>) => ({ claims: (c: Record<string, unknown>) => ({ ...c, ...change }) });
const headed = (change: Record<string, unknown>) => ({ header: (h: Record<string, unknown>) => ({ ...h, ...change }) });
const NO_LOGOUT: [string, LogoutTwist, RegExp, Twist?][] = [
  ...["iss", "aud", "iat", "exp", "jti", "events"].map((name): [string, LogoutTwist, RegExp] => [
    `without ${name}`,
    { claims: without(name) },
    new RegExp(name),
  ]),
  ["with neither sub nor sid", { claims: (c) => without("sid")(without("sub")(c)) }, /neither sub nor sid/],
  ["with an empty sid", claim({ sid: "" }), /sid/],
  ["with a sid that is no text", claim({ sid: 5 }), /sid/],
  ["with a sub that is no text", claim({ sub: ["u-1"] }), /sub/],
  ["with a nonce", claim({ nonce: "n" }), /nonce/],
  ["with a nonce of null", claim({ nonce: null }), /nonce/],
  ["with another issuer", claim({ iss: "https://evil.example" }), /iss/],
  ["with a slash added to the issuer", { claims: (c) => ({ ...c, iss: `${String(c.iss)}/` }) }, /iss/],
  ["for another client", claim({ aud: "other" }), /aud/],
  ["for other clients as well", claim({ aud: ["skoop", "other"] }), /other clients/],
  ["that has expired", claim({ exp: now() - 60 }), /exp/],
  ["made an hour ago", claim({ iat: now() - 3600, exp: now() + 3600 }), /iat/],
  ["made in the future", claim({ iat: now() + 3600, exp: now() + 7200 }), /iat/],
  ["with other events only", claim({ events: { "https://example.com/event": {} } }), /events/],
  ...[null, "yes", [], true].map((value): [string, LogoutTwist, RegExp] => [
    `whose event is ${JSON.stringify(value)}`,
    claim({ events: { [EVENT]: value } }),
    /events/,
  ]),
  ["whose events are a list", claim({ events: [EVENT] }), /events/],
  ["signed with another key", { key: "stranger" }, /signature/],
  ["with its signature cut off", { token: part(2, () => "") }, /signature/],
  ["with alg none", { ...headed({ alg: "none" }), token: part(2, () => "") }, /alg/],
  [
    "with alg none, which the metadata lists",
    { ...headed({ alg: "none" }), token: part(2, () => "") },
    /alg/,
    listing("RS256", "none"),
  ],
  ["with alg HS256, which the metadata lists", headed({ alg: "HS256" }), /alg/, listing("RS256", "HS256")],
  ["with an alg the metadata does not list", {}, /alg/, listing("ES256")],
  ["with an unknown kid", headed({ kid: "nope" }), /key/],
  ["with a crit header", headed({ crit: ["exp"] }), /crit|Extension/i],
  ["typed as an access token", headed({ typ: "at+jwt" }), /typ/],
  ["typed as nothing we know", headed({ typ: "secevent+jwt" }), /typ/],
  ["that is encrypted", { token: (jwt) => `${jwt}.x.y` }, /JWS|JWT|Compact/i],
  ["that is no JWT", { token: () => "nope" }, /JWS|JWT|Compact/i],
];
// Four columns each: bun hands a test with a parameter too many its `done`.
const ROWS = NO_LOGOUT.map(([name, twist, why, provider]) => [name, twist, why, { provider }] as const);
test.each(ROWS)("logout refused: a token %s", async (_, twist, why, { provider }) => {
  const r = rig();
  if (provider) r.idp.twist(provider);
  const lena = provider ? undefined : await everywhere(r);
  lines.splice(0);
  const res = await logOut(r, await r.idp.logoutToken({ sid: lena?.sid ?? "s", sub: "u-1" }, twist));
  expect([res.status, res.headers.get("cache-control"), await res.json()]).toEqual([
    400,
    "no-store",
    { error: "invalid_request", error_description: expect.stringMatching(why) },
  ]);
  if (lena) expect(await lena.alive()).toEqual([true, true, true]);
  expect(logged("sign-out from the provider refused")).toHaveLength(1);
});

test("logout refused: an ID token, sent here; and a logout token is no ID token", async () => {
  const r = rig();
  const { sid } = await everywhere(r);
  const idToken = r.idp.secrets.find((s) => s.split(".").length === 3) ?? "";
  expect((await logOut(r, idToken)).status).toBe(400);
  r.idp.twist({ idToken: () => logout });
  const logout = await r.idp.logoutToken({ sid, sub: "u-1" });
  expect(errorOf(await r.browser().signIn("u-1"))).toBe("failed");
});

test("logout accepted: typed or not, extra claims, events and fields, keys rotated, ES256 when listed", async () => {
  const good: LogoutTwist[] = [
    { header: without("typ") },
    ...["JWT", "jwt", "LOGOUT+JWT", "application/logout+jwt"].map((typ) => headed({ typ })),
    claim({ extra: { a: 1 }, aud: ["skoop"] }),
    claim({ events: { [EVENT]: {}, "https://example.com/event": { revoke_offline_access: true } } }),
    claim({ exp: now() - 10 }),
    headed({ jku: "http://127.0.0.1:1/", x5u: "http://127.0.0.1:1/" }),
  ];
  for (const [i, twist] of good.entries()) {
    const r = rig();
    const { sid, alive } = await everywhere(r);
    const body = new URLSearchParams({ logout_token: await r.idp.logoutToken({ sid }, twist), other: "x" });
    expect([i, (await logOut(r, undefined, { body })).status]).toEqual([i, 200]);
    expect(await alive()).toEqual([false, false, true]);
  }
  expect(lines.filter((l) => l.includes("127.0.0.1:1/"))).toEqual([]);

  const r = rig();
  r.idp.twist(listing("ES256"));
  await r.idp.rotate("ES256");
  expect((await logOut(r, await r.idp.logoutToken({ sub: "u-1" }))).status).toBe(200);
  setSystemTime(Date.now() + 31_000);
  await r.idp.rotate("ES256");
  expect((await logOut(r, await r.idp.logoutToken({ sub: "u-1" }))).status).toBe(200);
});

test("logout sent twice does nothing the second time, and is taken again when the first failed", async () => {
  const r = rig();
  const { tab } = await everywhere(r);
  const token = await r.idp.logoutToken({ sub: "u-1" });
  // Whatever goes wrong here is 400, so that the provider knows.
  r.db.$client.run("ALTER TABLE identities RENAME TO gone");
  expect((await logOut(r, token)).status).toBe(400);
  r.db.$client.run("ALTER TABLE gone RENAME TO identities");
  expect((await logOut(r, token)).status).toBe(200);
  await Bun.sleep(2);
  expect(errorOf(await tab.signIn("u-1"))).toBe("signed in, at /");
  expect((await logOut(r, token)).status).toBe(200);
  expect(unwrap(getSession(r.db, tab.session()))?.user.name).toBe("lena");
});

test("logout refused: anything but a form with one token of a sane size, and never a 500", async () => {
  const r = rig();
  const token = await r.idp.logoutToken({ sub: "u-1" });
  const bodies: RequestInit[] = [
    { body: new URLSearchParams({}) },
    {
      body: new URLSearchParams([
        ["logout_token", token],
        ["logout_token", token],
      ]),
    },
    { body: JSON.stringify({ logout_token: token }), headers: { "content-type": "application/json" } },
    { body: new URLSearchParams({ logout_token: token, pad: "x".repeat(1_000_000) }) },
  ];
  for (const [i, init] of bodies.entries()) {
    const res = await logOut(r, undefined, init);
    expect([i, res.status, (await res.json()).error]).toEqual([i, 400, "invalid_request"]);
  }
  // Keys or metadata that cannot be had.
  for (const down of ["jwks", "discovery"]) {
    const other = rig();
    other.idp.twist({ respond: (e) => (e === down ? new Response("", { status: 503 }) : undefined) });
    expect((await logOut(other, await other.idp.logoutToken({ sub: "u-1" }))).status).toBe(400);
  }
});

test("logout: a flood of forged ones costs the provider one look at its keys, and a real one still works", async () => {
  const r = rig();
  const { alive } = await everywhere(r);
  const before = r.calls("jwks").length;
  for (let i = 0; i < 40; i++)
    expect(
      (await logOut(r, await r.idp.logoutToken({ sub: "u-1" }, { key: "stranger", ...headed({ kid: `k${i}` }) })))
        .status,
    ).toBe(400);
  expect(r.calls("jwks").length - before).toBe(1);
  expect(lines.filter((l) => l.includes('"warn"') && l.includes("sign-out from the provider refused"))).toHaveLength(
    30,
  );
  expect((await logOut(r, await r.idp.logoutToken({ sub: "u-1" }))).status).toBe(200);
  expect(await alive()).toEqual([false, false, false]);
});

test("logout comes in at any address, on plain http too: the token is the proof", async () => {
  const r = rig({
    daemon: { origins: ["https://skoop.example.com"] },
    headers: { "x-forwarded-host": "skoop.example.com", "x-forwarded-proto": "https" },
  });
  const tab = r.browser();
  await tab.signIn("u-1");
  const res = await logOut(r, await r.idp.logoutToken({ sub: "u-1" }), { headers: { host: "skoop:5700" } });
  expect(res.status).toBe(200);
  expect(unwrap(getSession(r.db, tab.session()))).toBeUndefined();
  const { routes } = oauth({ db: r.db, config: unwrap(parseConfig({})), key, cliSecret: "cli" });
  const off = Bun.serve({ port: 0, routes });
  stops.push(() => off.stop(true));
  expect((await fetch(`http://localhost:${off.port}/oauth/oidc/backchannel-logout`, { method: "POST" })).status).toBe(
    404,
  );
});

test("logout of one session takes a code not yet redeemed with it", async () => {
  const r = rig();
  const { tab, sid, redeem } = await everywhere(r);
  const code = locationOf(await tab.go(authorize(r.origin))).searchParams.get("code") ?? "";
  await logOut(r, await r.idp.logoutToken({ sid }));
  const res = await redeem({
    grant_type: "authorization_code",
    code,
    redirect_uri: `${r.origin}/callback`,
    code_verifier: verifier,
  });
  expect(res.status).toBe(400);
});

test("logout: a body in very many small parts does not keep everyone else waiting", async () => {
  const r = rig();
  await logOut(r, "warm");
  const chunk = (s: string) => `${s.length.toString(16)}\r\n${s}\r\n`;
  const answer = Promise.withResolvers<string>();
  const cpu = process.cpuUsage();
  const socket = await Bun.connect({
    hostname: "localhost",
    port: Number(new URL(r.origin).port),
    socket: { data: (_, bytes) => answer.resolve(bytes.toString()) },
  });
  socket.write(
    [
      "POST /oauth/oidc/backchannel-logout HTTP/1.1",
      "Host: skoop",
      "Content-Type: application/x-www-form-urlencoded",
      "Transfer-Encoding: chunked",
      "\r\n",
    ].join("\r\n"),
  );
  const body = Buffer.from(chunk("logout_token=") + chunk("x").repeat(60_000) + chunk(""));
  for (let at = 0; at < body.length;) {
    at += socket.write(body.subarray(at));
    await Bun.sleep(0);
  }
  expect(await answer.promise).toStartWith("HTTP/1.1 400");
  socket.end();
  expect(process.cpuUsage(cpu).user / 1e6).toBeLessThan(1);
});

test("logout: junk sent by a stranger does not take the reasons of failed sign-ins out of the log", async () => {
  const r = rig();
  for (let i = 0; i < 40; i++) await logOut(r, "junk");
  await r.browser().go("/oauth/oidc/callback");
  expect(logged("login refused")).toMatchObject([{ level: "warn" }]);
});

test("logout: a session named with somebody else's sub does not end a sign-in under way", async () => {
  const r = rig();
  const tab = r.browser();
  const callback = await r.idp.approve((await tab.start()).href, "u-1");
  const racing: Promise<Response>[] = [];
  r.idp.twist({
    claims: (c) => {
      racing.push(r.idp.logoutToken({ sid: String(c.sid), sub: "u-3" }).then((token) => logOut(r, token)));
      return without("preferred_username")(c);
    },
  });
  r.idp.hold("userinfo", () => Promise.all(racing));
  expect(errorOf(await tab.go(callback))).toBe("signed in, at /");
});

test("a provider that closes its connections between two requests is asked over a new one", async () => {
  const { idp, browser } = rig();
  await browser().signIn();
  // Pooled ones are sent on just as the other end goes, and a code may not be sent twice.
  expect(idp.requests.length).toBeGreaterThan(2);
  expect(new Set(idp.peers).size).toBe(idp.peers.length);
});

test("logout: a sign-in under way when its session ends does not outlive it; one begun after does", async () => {
  for (const who of [(sid: string) => ({ sid, sub: "u-1" }), (sid: string) => ({ sid }), () => ({ sub: "u-1" })]) {
    const r = rig();
    const tab = r.browser();
    const callback = await r.idp.approve((await tab.start()).href, "u-1");
    // The provider has answered; its sign-out arrives before Skoop is done with that.
    r.idp.twist({
      claims: (c) => {
        const sid = String(c.sid);
        const ended = r.idp.logoutToken(who(sid)).then((token) => logOut(r, token));
        racing.push(ended);
        return without("preferred_username")(c);
      },
    });
    const racing: Promise<Response>[] = [];
    // UserInfo waits for the sign-out to be done.
    r.idp.hold("userinfo", () => Promise.all(racing));
    expect(errorOf(await tab.go(callback))).toBe("expired");
    expect([tab.session(), r.names()]).toEqual(["", []]);
    expect((await racing[0])?.status).toBe(200);
    r.idp.hold("userinfo");
    r.idp.twist({});
    await Bun.sleep(2);
    expect(errorOf(await tab.signIn("u-1"))).toBe("signed in, at /");
  }
});

test("before it is saved, a provider that is silent and one that calls itself something else are told apart", async () => {
  const idp = serveFakeOidc({ people: PEOPLE });
  const at = (issuer: string) =>
    oidcProvider({
      issuer,
      client_id: idp.clientId,
      client_secret: idp.clientSecret,
      scopes: [],
      allow_http: false,
      groups_claim: "groups",
    }).test();
  expect((await at(idp.issuer)).isOk()).toBe(true);
  expect(await at(`${idp.issuer}/`)).toMatchObject({
    error: { code: "provider_misnamed", params: { key: "auth.oidc.issuer", itself: idp.issuer } },
  });
  await idp.stop();
  expect(await at(idp.issuer)).toMatchObject({
    error: { code: "provider_unreachable", params: { key: "auth.oidc.issuer" } },
  });
});
