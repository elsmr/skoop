import { afterAll, afterEach, expect, setSystemTime, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Role } from "@skoop/contract";
import {
  configureLog,
  createSession,
  createUser,
  decideDeviceCode,
  DEVICE_GRANT,
  type Db,
  getSession,
  getUser,
  getUserByName,
  linkIdentity,
  listUsers,
  openDb,
  parseConfig,
  scimRoleOf,
  signingKey,
  signInIdentity,
  updateUser,
  verifyPassword,
} from "@skoop/core";
import { unwrap } from "@skoop/core/test";
import * as v from "valibot";
import { oauth } from "./oauth";
import { scim } from "./scim";

const root = mkdtempSync(join(tmpdir(), "skoop-scim-"));
const key = unwrap(await signingKey(join(root, "oauth.pem")));
const TOKEN = "a-token-that-is-long-enough-0123456789";
const ISSUER = "https://id.example";
const USER = "urn:ietf:params:scim:schemas:core:2.0:User";
const GROUP = "urn:ietf:params:scim:schemas:core:2.0:Group";
const ERROR = "urn:ietf:params:scim:api:messages:2.0:Error";
const LIST = "urn:ietf:params:scim:api:messages:2.0:ListResponse";
const ROLES = { owner_groups: ["admins"], manager_groups: ["crew"], viewer_groups: ["family"] };

type Line = { level: string; msg: string } & Record<string, unknown>;
const lines: Line[] = [];
configureLog({ sinks: [(level, msg, fields) => lines.push({ level, msg, ...fields })], level: "debug" });
const stops: (() => Promise<void>)[] = [];
afterEach(async () => {
  setSystemTime();
  const all = JSON.stringify(lines.splice(0));
  await Promise.all(stops.splice(0).map((stop) => stop()));
  // Whatever a test did: never the token, nor a word of a body that is not kept.
  expect(all).not.toContain(TOKEN);
  expect(all).not.toContain("hunter2");
});
afterAll(() => configureLog({ sinks: [], level: "info" }));
// Copies, as a matcher given to `expect` takes the place of what it matched.
const kept = () => lines.map((l) => ({ ...l }));
const logged = (msg: string) => kept().filter((l) => l.msg === msg);
const notable = () => kept().filter((l) => l.level !== "debug");

const Answered = v.looseObject({
  id: v.optional(v.string(), ""),
  meta: v.optional(v.looseObject({ location: v.string() }), { location: "" }),
  totalResults: v.optional(v.number()),
  Resources: v.optional(v.array(v.looseObject({ id: v.optional(v.string(), "") })), []),
  scimType: v.optional(v.string()),
  detail: v.optional(v.string()),
});
type Options = {
  scim?: Record<string, unknown>;
  oidc?: Record<string, unknown>;
  daemon?: Record<string, unknown>;
  db?: Db;
};
const rig = ({ scim: own = {}, oidc = {}, daemon = {}, db: given }: Options = {}) => {
  const config = unwrap(
    parseConfig({
      daemon,
      auth: {
        oidc: { issuer: ISSUER, client_id: "x", client_secret: "never sent", name: "Halden ID", ...oidc },
        scim: { token: TOKEN, token_expires: "2999-12-31", ...own },
      },
    }),
  );
  const db = given ?? unwrap(openDb(":memory:"));
  const auth = oauth({ db, config, key, cliSecret: "cli" });
  const srv = Bun.serve({
    port: 0,
    routes: {
      ...auth.routes,
      ...scim({ db, config, at: auth.at }).routes,
      "/api/users": auth.guard("users:read", () => Response.json([])),
    },
    fetch: () => new Response("the web app", { status: 200 }),
  });
  stops.push(() => srv.stop(true));
  const origin = `http://localhost:${srv.port}`;
  const base = `${origin}/scim/v2`;
  const send = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await fetch(path.startsWith("http") ? path : `${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${TOKEN}`, ...headers },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
    const text = await res.text();
    const raw: unknown = text ? JSON.parse(text) : {};
    return { status: res.status, headers: res.headers, text, raw, body: v.parse(Answered, raw) };
  };
  const add = async (userName: string, more: Record<string, unknown> = {}) => {
    const made = await send("POST", "/Users", { schemas: [USER], userName, externalId: `x-${userName}`, ...more });
    expect([made.status, made.body.detail]).toEqual([201, undefined]);
    return made.body.id;
  };
  const group = async (displayName: string, members: string[], more: Record<string, unknown> = {}) => {
    const made = await send("POST", "/Groups", { displayName, members: members.map((value) => ({ value })), ...more });
    expect([made.status, made.body.detail]).toEqual([201, undefined]);
    return made.body.id;
  };
  const person = (name: string) => unwrap(getUserByName(db, name));
  const signIn = (subject: string, role?: Role | null) =>
    unwrap(signInIdentity(db, { issuer: ISSUER, subject, name: subject, role, scimRole: scimRoleOf(config) }));
  const owner = () => unwrap(createUser(db, { name: "boss", role: "owner", passwordHash: "x" }));
  return { db, config, auth, origin, base, send, add, group, person, signIn, owner };
};
type Rig = ReturnType<typeof rig>;
const said = ({ status, body }: Awaited<ReturnType<Rig["send"]>>) => [status, body.scimType];
const day = Temporal.Duration.from({ days: 1 });

// ---- access ------------------------------------------------------------------

test("plain http is refused, and the log says to replace the token; https by a listed proxy, and allow_http, are not", async () => {
  const origins = ["https://skoop.example", "http://skoop.lan"];
  const { send } = rig({ daemon: { origins } });
  const plain = { "x-forwarded-host": "skoop.lan", "x-forwarded-proto": "http" };
  expect(said(await send("GET", "/Users", undefined, plain))).toEqual([403, undefined]);
  expect(said(await send("GET", "/ServiceProviderConfig", undefined, plain))).toEqual([403, undefined]);
  expect(logged("scim refused")).toMatchObject([{ level: "warn", why: expect.stringContaining("daemon.origins") }]);
  expect(String(logged("scim refused")[0]?.replace)).toContain("in clear");
  const proxied = { "x-forwarded-host": "skoop.example", "x-forwarded-proto": "https" };
  const listed = await send("POST", "/Users", { userName: "lena" }, proxied);
  expect(listed.body.meta.location).toStartWith("https://skoop.example/scim/v2/Users/");
  expect(said(await send("GET", "/Users", undefined, { "x-forwarded-host": "evil.example" }))).toEqual([
    400,
    undefined,
  ]);

  lines.splice(0);
  const lenient = rig({ daemon: { origins }, scim: { allow_http: true } });
  expect((await lenient.send("GET", "/Users", undefined, plain)).status).toBe(200);
  expect(notable()).toMatchObject([{ level: "warn", msg: expect.stringContaining("auth.scim.allow_http") }]);
});

test("the token: 401 without one and says nothing more, invalid_token for a wrong one, 400 for none after Bearer", async () => {
  const { send, base } = rig();
  const asked = async (authorization?: string) => {
    const res = await fetch(`${base}/Users`, { headers: authorization === undefined ? {} : { authorization } });
    return [res.status, res.headers.get("www-authenticate")];
  };
  expect(await asked()).toEqual([401, 'Bearer realm="skoop-scim"']);
  expect(await asked("Basic eDp5")).toEqual([401, 'Bearer realm="skoop-scim"']);
  expect(await asked("Bearer wrong")).toEqual([
    401,
    'Bearer realm="skoop-scim", error="invalid_token", error_description="wrong token"',
  ]);
  expect(await asked("Bearer ")).toEqual([
    400,
    'Bearer realm="skoop-scim", error="invalid_request", error_description="no token after Bearer"',
  ]);
  for (const scheme of ["Bearer", "bearer", "BEARER"]) expect((await asked(`${scheme} ${TOKEN}`))[0]).toBe(200);
  expect((await fetch(`${base}/Users?access_token=${TOKEN}`)).status).toBe(401);
  expect((await send("GET", "/Users", undefined, { authorization: `Bearer ${TOKEN}x` })).status).toBe(401);
});

test("the token has an end: it works through its last day in UTC, with a warning a day from 30 days before", async () => {
  setSystemTime(new Date("2027-04-29T12:00:00Z"));
  const { send } = rig({ scim: { token_expires: "2027-05-31" } });
  const about = () => kept().filter((l) => l.msg.startsWith("auth.scim.token"));
  await send("GET", "/Users");
  expect(about()).toEqual([]);
  setSystemTime(new Date("2027-05-01T00:00:00Z"));
  await send("GET", "/Users");
  await send("GET", "/Users");
  expect(about()).toMatchObject([{ level: "warn", msg: expect.stringContaining("soon"), last_day: "2027-05-31" }]);
  setSystemTime(new Date("2027-05-31T23:59:59Z"));
  expect((await send("GET", "/Users")).status).toBe(200);
  setSystemTime(new Date("2027-06-01T00:00:00Z"));
  const over = await send("GET", "/Users");
  expect([over.status, over.headers.get("www-authenticate")]).toEqual([
    401,
    'Bearer realm="skoop-scim", error="invalid_token", error_description="the token has expired"',
  ]);
  setSystemTime(new Date("2027-06-02T00:00:00Z"));
  await send("GET", "/Users");
  expect(about().at(-1)).toMatchObject({ level: "warn", msg: expect.stringContaining("has expired") });
});

test("the token opens nothing but /scim/v2, and no token of Skoop's opens that", async () => {
  const { send, origin, auth, owner, db } = rig();
  const boss = owner();
  expect((await fetch(`${origin}/api/users`, { headers: { authorization: `Bearer ${TOKEN}` } })).status).toBe(401);
  const media = await auth.mediaToken(origin, { userId: boss.id });
  const session = unwrap(createSession(db, boss.id, day));
  for (const authorization of [`Bearer ${media}`, `Bearer ${session}`])
    expect((await send("GET", "/Users", undefined, { authorization })).status).toBe(401);
  expect((await fetch(`${origin}/scim/v2/Users`, { headers: { cookie: `skoop_as=${session}` } })).status).toBe(401);
});

test("thirty wrong tokens throttle the address; the right one still works there, and so does signing in", async () => {
  const { send, origin, db } = rig();
  const passwordHash = await Bun.password.hash("correct horse", { algorithm: "bcrypt", cost: 4 });
  unwrap(createUser(db, { name: "boss", role: "owner", passwordHash }));
  const wrong = () => send("GET", "/Users", undefined, { authorization: "Bearer nope" });
  for (const _ of Array.from({ length: 30 })) expect((await wrong()).status).toBe(401);
  const slowed = await wrong();
  expect([slowed.status, Number(slowed.headers.get("retry-after")) > 0]).toEqual([429, true]);
  expect((await send("GET", "/Users")).status).toBe(200);
  const login = await fetch(`${origin}/oauth/login`, {
    method: "POST",
    headers: { "sec-fetch-site": "same-origin", "content-type": "application/json" },
    body: JSON.stringify({ name: "boss", password: "correct horse" }),
  });
  expect(login.status).toBe(200);
  expect(logged("scim refused")).toHaveLength(30);
});

test("off without auth.scim: 404, as SCIM, for its config too", async () => {
  const db = unwrap(openDb(":memory:"));
  const config = unwrap(parseConfig({}));
  const routes = scim({ db, config, at: () => "http://localhost" }).routes;
  const srv = Bun.serve({ port: 0, routes });
  stops.push(() => srv.stop(true));
  for (const path of ["Users", "ServiceProviderConfig", "x"]) {
    const res = await fetch(`http://localhost:${srv.port}/scim/v2/${path}`);
    expect([res.status, (await res.json()).schemas]).toEqual([404, [ERROR]]);
  }
});

test("only who the provider has sent is there: not a local account, nor someone who only signed in", async () => {
  const { send, owner, signIn, add } = rig();
  owner();
  signIn("lena");
  expect((await send("GET", "/Users")).body).toMatchObject({ totalResults: 0, Resources: [] });
  for (const name of ["boss", "lena"])
    expect((await send("GET", `/Users?filter=userName eq "${name}"`)).body.totalResults).toBe(0);
  // The name of someone who is not there is no conflict, and says nothing about them.
  await add("boss");
  expect((await send("GET", "/Users")).body.Resources).toMatchObject([{ userName: "boss" }]);
});

// ---- HTTP and format -----------------------------------------------------------

test("every refusal is SCIM's, with the status in both places", async () => {
  const { send, add, base, db } = rig();
  const id = await add("lena");
  const big = JSON.stringify({ userName: "x".repeat(1024 * 1024) });
  const all: [number, string | undefined, Awaited<ReturnType<typeof send>>][] = [
    [400, "invalidSyntax", await send("POST", "/Users", "{")],
    [400, "invalidSyntax", await send("POST", "/Users", "[]")],
    [400, "invalidValue", await send("POST", "/Users", {})],
    [400, "invalidFilter", await send("GET", "/Users?filter=x")],
    [401, undefined, await send("GET", "/Users", undefined, { authorization: "" })],
    [404, undefined, await send("GET", "/Users/nobody")],
    [404, undefined, await send("GET", "/Nothing")],
    [404, undefined, await send("GET", "")],
    [404, undefined, await send("GET", `/Users/${id}/more`)],
    [404, undefined, await send("GET", base.replace("v2", "v1/Users"))],
    [404, undefined, await send("GET", "/%E0%A4%A")],
    [405, undefined, await send("PUT", "/Users", {})],
    [409, "uniqueness", await send("POST", "/Users", { userName: "lena" })],
    [412, undefined, await send("PUT", `/Users/${id}`, { userName: "lena" }, { "if-match": '"x"' })],
    [413, undefined, await send("POST", "/Users", big)],
    [501, undefined, await send("PATCH", `/Users/${id}`, {})],
    ...(await Promise.all(
      ["/Me", "/Bulk", "/.search", "/Users/.search", "/Groups/.search"].map(
        async (path): Promise<[number, undefined, Awaited<ReturnType<typeof send>>]> => [
          501,
          undefined,
          await send("POST", path, {}),
        ],
      ),
    )),
  ];
  db.$client.run("DROP TABLE scim_members");
  all.push(
    [500, undefined, await send("GET", "/Groups")],
    [500, undefined, await send("POST", "/Groups", { displayName: "g" })],
  );
  for (const [status, scimType, r] of all) {
    expect([r.status, r.raw]).toEqual([
      status,
      {
        schemas: [ERROR],
        status: String(status),
        detail: expect.stringMatching(/./),
        ...(scimType === undefined ? {} : { scimType }),
      },
    ]);
    expect(r.headers.get("content-type")).toBe("application/scim+json");
  }
  // The reason is ours to read, not the provider's.
  expect(all.at(-1)?.[2].text).not.toContain("scim_members");
});

test("a method a path does not take: 405 that lists what it does", async () => {
  const { send, add } = rig();
  const id = await add("lena");
  const allow = async (method: string, path: string) => (await send(method, path, {})).headers.get("allow");
  expect(await allow("PUT", "/Users")).toBe("GET, POST");
  expect(await allow("DELETE", "/Groups")).toBe("GET, POST");
  expect(await allow("POST", `/Users/${id}`)).toBe("GET, PUT, DELETE");
  expect(await allow("POST", "/Schemas")).toBe("GET");
  expect(await allow("POST", "/ServiceProviderConfig")).toBe("GET");
});

test("JSON in UTF-8, typed as SCIM's unless only the plain type is wanted; HEAD is a GET without the body", async () => {
  const { send, base } = rig();
  const type = async (headers: Record<string, string>) =>
    (await send("GET", "/Users", undefined, headers)).headers.get("content-type");
  expect(await type({})).toBe("application/scim+json");
  expect(await type({ accept: "application/scim+json" })).toBe("application/scim+json");
  expect(await type({ accept: "application/json" })).toBe("application/json");
  const jose = await send("POST", "/Users", { userName: "José 山" }, { "content-type": "application/scim+json" });
  expect(jose.raw).toMatchObject({ userName: "José 山" });
  expect(await send("GET", `/Users/${jose.body.id}`)).toMatchObject({ raw: { userName: "José 山" } });
  const latin = await fetch(`${base}/Users`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}` },
    body: Buffer.from('{"userName":"Jos\xe9"}', "latin1"),
  });
  expect(latin.status).toBe(400);
  const head = await fetch(`${base}/Users`, { method: "HEAD", headers: { authorization: `Bearer ${TOKEN}` } });
  expect([head.status, await head.text()]).toEqual([200, ""]);
});

test("attribute names have no case, in a body, a filter or attributes, and may have their schema before them", async () => {
  const { send } = rig();
  const made = await send("POST", "/Users", { USERNAME: "lena", ExternalID: "x", Active: false });
  expect(made.raw).toMatchObject({ userName: "lena", externalId: "x", active: false });
  for (const name of ["USERNAME", `${USER}:userName`, `${USER.toUpperCase()}:username`]) {
    expect((await send("GET", `/Users?filter=${name} EQ "LENA"`)).body.totalResults).toBe(1);
    const only = await send("GET", `/Users/${made.body.id}?attributes=${name}`);
    expect(only.raw).toEqual({ schemas: [USER], id: made.body.id, userName: "lena" });
  }
  // Which of the two is meant, nobody can say.
  expect(said(await send("POST", "/Users", '{"userName":"a","USERNAME":"b"}'))).toEqual([400, "invalidSyntax"]);
});

test("what is not known in a query or a body is left alone", async () => {
  const { send, add } = rig();
  await add("lena");
  for (const q of ["foo=1", "cursor=", "sortBy=userName&sortOrder=descending"])
    expect((await send("GET", `/Users?${q}`)).body.totalResults).toBe(1);
  const more = await send("POST", "/Users", {
    schemas: [USER, "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User"],
    userName: "omar",
    password: "hunter2",
    emails: [{ value: "omar@halden.example" }],
    groups: [{ value: "x" }],
    "urn:ietf:params:scim:schemas:extension:enterprise:2.0:User": { department: "x" },
  });
  expect([more.status, Object.keys(v.parse(v.looseObject({}), more.raw))]).toEqual([
    201,
    ["schemas", "id", "userName", "active", "meta"],
  ]);
  expect(more.raw).toMatchObject({ schemas: [USER] });
});

test("a password sent along goes nowhere: not in the answer, the log or the database", async () => {
  const { send, db, person } = rig();
  const made = await send("POST", "/Users", { userName: "lena", password: "hunter2-hunter2" });
  expect(made.text).not.toContain("hunter2");
  expect(person("lena")?.passwordHash).toBeNull();
  expect(Buffer.from(db.$client.serialize()).includes("hunter2")).toBe(false);
  // Nor when what is wrong is quoted back (see afterEach).
  const members = [{ value: "hunter2" }];
  expect((await send("POST", "/Groups", { displayName: "g", members })).body.detail).toContain("hunter2");
});

test("If-Match: only * matches, as there are no ETags, and then nothing changes", async () => {
  const { send, add } = rig();
  const id = await add("lena");
  for (const tag of ['"x"', 'W/"x"', '"a", "b"']) {
    expect((await send("PUT", `/Users/${id}`, { userName: "no" }, { "if-match": tag })).status).toBe(412);
    expect((await send("DELETE", `/Users/${id}`, undefined, { "if-match": tag })).status).toBe(412);
  }
  const put = await send("PUT", `/Users/${id}`, { userName: "yes" }, { "if-match": "*" });
  expect([put.status, put.headers.get("etag"), put.raw]).toEqual([
    200,
    null,
    expect.objectContaining({ userName: "yes" }),
  ]);
});

// ---- resources -----------------------------------------------------------------

test.each(["Users", "Groups"])("/%s: id and meta are ours, whatever is sent", async (path) => {
  setSystemTime(new Date("2027-01-02T03:04:05.678Z"));
  const { send, base } = rig();
  const name = path === "Users" ? "userName" : "displayName";
  const sent = {
    [name]: "one",
    id: "bulkId:1",
    meta: { created: "1999-01-01T00:00:00Z", resourceType: "Thing", location: "x" },
  };
  const made = await send("POST", `/${path}`, sent);
  const at = "2027-01-02T03:04:05.678Z";
  const location = `${base}/${path}/${made.body.id}`;
  expect(made.body.id).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  const meta = { resourceType: path.slice(0, -1), created: at, lastModified: at, location };
  expect(made.raw).toMatchObject({ meta });
  expect(made.raw).not.toHaveProperty("externalId");
  expect([made.status, made.headers.get("location"), made.headers.get("content-location")]).toEqual([
    201,
    location,
    location,
  ]);
  const got = await send("GET", location);
  expect([got.status, got.raw, got.headers.get("content-location")]).toEqual([200, made.raw, location]);

  setSystemTime(new Date("2027-01-02T03:04:06.000Z"));
  const put = await send("PUT", `/${path}/${made.body.id}`, { ...sent, [name]: "two" });
  expect([put.status, put.raw, put.headers.get("content-location")]).toEqual([
    200,
    {
      ...v.parse(v.looseObject({}), made.raw),
      [name]: "two",
      meta: { ...meta, lastModified: "2027-01-02T03:04:06Z" },
    },
    location,
  ]);
  expect((await send("GET", location)).raw).toEqual(put.raw);

  expect((await send("DELETE", `/${path}/${made.body.id}`)).status).toBe(204);
  for (const method of ["GET", "PUT", "DELETE"])
    expect((await send(method, location, method === "PUT" ? { [name]: "two" } : undefined)).status).toBe(404);
  expect((await send("GET", `/${path}`)).body).toMatchObject({ totalResults: 0, Resources: [] });
  const again = await send("POST", `/${path}`, { [name]: "two" });
  expect([again.status, again.body.id === made.body.id]).toEqual([201, false]);
});

test("PUT to an id that is not there makes nothing, and a user's id is no group's", async () => {
  const { send, add, group } = rig();
  const [lena, family] = [await add("lena"), await group("family", [])];
  for (const path of ["/Users/x", `/Users/${family}`, "/Groups/x", `/Groups/${lena}`])
    expect((await send("PUT", path, { userName: "new", displayName: "new" })).status).toBe(404);
  expect((await send("GET", "/Users")).body.totalResults).toBe(1);
  expect((await send("GET", "/Groups")).body.totalResults).toBe(1);
});

test.each([
  ["Users", "userName"],
  ["Groups", "displayName"],
])("/%s: %s is required and is text, in a POST and in a PUT", async (path, name) => {
  const { send } = rig();
  const { id } = (await send("POST", `/${path}`, { [name]: "one" })).body;
  for (const wrong of [undefined, null, "", "  ", [], 7, "a\u0000b", "x".repeat(1001)]) {
    expect(said(await send("POST", `/${path}`, { [name]: wrong }))).toEqual([400, "invalidValue"]);
    expect(said(await send("PUT", `/${path}/${id}`, { [name]: wrong }))).toEqual([400, "invalidValue"]);
  }
  for (const wrong of [{ externalId: 7 }, { externalId: "" }, { externalId: "x".repeat(256) }])
    expect(said(await send("POST", `/${path}`, { [name]: "two", ...wrong }))).toEqual([400, "invalidValue"]);
  expect((await send("GET", `/${path}`)).body.totalResults).toBe(1);
});

test("userName is unique without case, however it is typed; the name in Skoop is one of its own", async () => {
  const { send, add, person } = rig();
  await add("elias");
  await add("JOSÉ");
  for (const same of ["ELIAS", "ｅｌｉａｓ", "José", "jose\u0301"])
    expect([same, said(await send("POST", "/Users", { userName: same }))]).toEqual([same, [409, "uniqueness"]]);
  const other = await add("omar");
  expect(said(await send("PUT", `/Users/${other}`, { userName: "Elias" }))).toEqual([409, "uniqueness"]);
  expect((await send("PUT", `/Users/${other}`, { userName: "OMAR" })).raw).toMatchObject({ userName: "OMAR" });
  // Renamed there, they are who they were here.
  expect((await send("PUT", `/Users/${other}`, { userName: "magda@halden.example" })).status).toBe(200);
  expect([person("omar")?.active, person("magda")]).toEqual([true, undefined]);
});

test("userName is kept as it was sent, quotes and all", async () => {
  const { send } = rig();
  const userName = `o'h"ara\\ '; DROP TABLE users; --`;
  const made = await send("POST", "/Users", { userName });
  expect(made.raw).toMatchObject({ userName });
  const filter = encodeURIComponent(`userName eq ${JSON.stringify(userName)}`);
  expect((await send("GET", `/Users?filter=${filter}`)).body.Resources).toMatchObject([{ id: made.body.id }]);
});

test("externalId keeps its case and is compared with it; twice is a conflict", async () => {
  const { send } = rig();
  const made = async (userName: string, externalId: unknown) =>
    said(await send("POST", "/Users", { userName, externalId }));
  expect(await made("a", "Ab")).toEqual([201, undefined]);
  expect(await made("b", "ab")).toEqual([201, undefined]);
  expect(await made("c", "ab")).toEqual([409, "uniqueness"]);
  expect((await send("GET", '/Users?filter=externalId eq "ab"')).body.Resources).toMatchObject([{ userName: "b" }]);
  expect((await send("GET", '/Users?filter=externalId eq "AB"')).body.totalResults).toBe(0);
  // Nothing, in each of its spellings, is not the same twice.
  for (const [i, none] of [null, [], undefined].entries()) {
    const r = await send("POST", "/Users", { userName: `n${i}`, externalId: none });
    expect([r.status, "externalId" in v.parse(v.looseObject({}), r.raw)]).toEqual([201, false]);
  }
  const group = async (externalId: string) => said(await send("POST", "/Groups", { displayName: "g", externalId }));
  expect([await group("g"), await group("g"), await group("G")]).toEqual([
    [201, undefined],
    [409, "uniqueness"],
    [201, undefined],
  ]);
});

test("active: true unless said otherwise in a POST; left out of a PUT it stays; only true and false", async () => {
  const { send, add, person } = rig();
  const id = await add("lena");
  const put = async (more: Record<string, unknown>) =>
    (await send("PUT", `/Users/${id}`, { userName: "lena", ...more })).raw;
  expect(await put({ active: false })).toMatchObject({ active: false });
  expect(person("lena")?.active).toBe(false);
  for (const more of [{}, { active: null }]) expect(await put(more)).toMatchObject({ active: false });
  // Off is still there to see.
  expect((await send("GET", "/Users")).body.Resources).toMatchObject([{ id, active: false }]);
  expect(await put({ active: true })).toMatchObject({ active: true });
  expect(person("lena")?.active).toBe(true);
  expect(await put({})).toMatchObject({ active: true });
  for (const active of ["true", 1]) expect(await put({ active })).toMatchObject({ scimType: "invalidValue" });
});

// ---- reading -------------------------------------------------------------------

test("attributes gives only those, excludedAttributes all but those, id and schemas always, on every answer", async () => {
  const { send, add, group } = rig();
  const lena = await add("lena");
  const family = await group("family", [lena]);
  const keys = (raw: unknown) => Object.keys(v.parse(v.looseObject({}), raw)).toSorted();
  const put = { userName: "lena" };
  for (const r of [
    await send("GET", `/Users/${lena}?attributes=userName`),
    await send("PUT", `/Users/${lena}?attributes=userName`, put),
    await send("POST", "/Users?attributes=userName", { userName: "omar" }),
  ])
    expect(keys(r.raw)).toEqual(["id", "schemas", "userName"]);
  const listed = await send("GET", "/Users?attributes=userName, emails");
  expect(listed.body.Resources.map(keys)).toEqual([
    ["id", "schemas", "userName"],
    ["id", "schemas", "userName"],
  ]);
  expect(keys((await send("GET", `/Groups/${family}?excludedAttributes=members`)).raw)).toEqual([
    "displayName",
    "id",
    "meta",
    "schemas",
  ]);
  expect(keys((await send("GET", `/Users/${lena}?excludedAttributes=id,schemas,active`)).raw)).toEqual([
    "externalId",
    "id",
    "meta",
    "schemas",
    "userName",
  ]);
  // Parts of one.
  expect((await send("GET", `/Groups/${family}?attributes=members.value,${GROUP}:displayName`)).raw).toEqual({
    schemas: [GROUP],
    id: family,
    displayName: "family",
    members: [{ value: lena }],
  });
  expect((await send("GET", `/Users/${lena}?attributes=meta.location`)).raw).toEqual({
    schemas: [USER],
    id: lena,
    meta: { location: expect.stringContaining(lena) },
  });
  expect((await send("GET", `/Groups/${family}?excludedAttributes=members.$ref,members.type`)).raw).toMatchObject({
    members: [{ value: lena }],
  });
  const both = await send("PUT", `/Users/${lena}?attributes=id&excludedAttributes=id`, { userName: "changed" });
  expect(said(both)).toEqual([400, "invalidValue"]);
  expect((await send("GET", `/Users/${lena}`)).raw).toMatchObject({ userName: "lena" });
});

test("lists: a part when asked for one, never more, with the total of all", async () => {
  const { send, add } = rig();
  for (const name of ["a", "b", "c"]) await add(name);
  const page = async (q: string) => {
    const { raw } = await send("GET", `/Users${q}`);
    const list = v.parse(
      v.strictObject({
        schemas: v.tuple([v.literal(LIST)]),
        totalResults: v.number(),
        startIndex: v.number(),
        itemsPerPage: v.number(),
        Resources: v.array(v.looseObject({ userName: v.string() })),
      }),
      raw,
    );
    expect(list.itemsPerPage).toBe(list.Resources.length);
    return [list.totalResults, list.startIndex, list.Resources.map((u) => u.userName).join("")];
  };
  expect(await page("")).toEqual([3, 1, "abc"]);
  expect(await page("?count=2")).toEqual([3, 1, "ab"]);
  expect(await page("?count=2&startIndex=3")).toEqual([3, 3, "c"]);
  expect(await page("?count=0")).toEqual([3, 1, ""]);
  expect(await page("?count=-1")).toEqual([3, 1, ""]);
  expect(await page("?startIndex=0&count=1")).toEqual([3, 1, "a"]);
  expect(await page("?startIndex=-5&count=1")).toEqual([3, 1, "a"]);
  expect(await page("?startIndex=99999999999999999999&count=99999999999999999999")).toEqual([3, 2 ** 31, ""]);
  for (const wrong of ["count=two", "startIndex=1.5", "count="])
    expect(said(await send("GET", `/Users?${wrong}`))).toEqual([400, "invalidValue"]);
});

test("filters: one attribute with eq, compared as its schema says; anything else is refused, never ignored", async () => {
  const { send, add, group } = rig();
  await add("lena");
  await add("omar");
  await group("Family", []);
  await group("family", []);
  await group("Famílie", []);
  const found = async (path: string, filter: string) =>
    (await send("GET", `${path}?filter=${encodeURIComponent(filter)}`)).body.Resources.map(
      (r) => r.userName ?? r.displayName,
    );
  expect(await found("/Users", 'userName eq "LENA"')).toEqual(["lena"]);
  expect(await found("/Users", 'externalId eq "x-omar"')).toEqual(["omar"]);
  expect(await found("/Users", 'externalId eq "X-OMAR"')).toEqual([]);
  expect(await found("/Users", 'userName eq "nobody"')).toEqual([]);
  expect(await found("/Groups", 'displayName eq "FAMILY"')).toEqual(["Family", "family"]);
  expect(await found("/Groups", 'displayName eq "FAMÍLIE"')).toEqual(["Famílie"]);
  const paged = await send("GET", '/Groups?filter=displayName eq "family"&count=1&startIndex=2');
  expect(paged.body).toMatchObject({ totalResults: 2, Resources: [{ displayName: "family" }] });
  for (const filter of [
    'userName co "e"',
    'userName eq "lena" and active eq true',
    'not (userName eq "lena")',
    'emails eq "x"',
    'displayName eq "x"',
    "active eq true",
    "userName eq lena",
    'userName eq "lena',
    'userName eq "le\\na" x',
    'userName eq "\\x"',
    "userName pr",
    "",
  ])
    expect([filter, said(await send("GET", `/Users?filter=${encodeURIComponent(filter)}`))]).toEqual([
      filter,
      [400, "invalidFilter"],
    ]);
  const twice = await send("GET", '/Users?filter=userName eq "lena"&filter=userName eq "omar"');
  expect(said(twice)).toEqual([400, "invalidFilter"]);
});

// ---- discovery -----------------------------------------------------------------

test("/ServiceProviderConfig says what there is, and is open, as it says how to authenticate", async () => {
  const { base } = rig();
  expect(kept().map((l) => l.msg)).toEqual(
    expect.arrayContaining([expect.stringContaining("auth.scim without daemon.origins")]),
  );
  const res = await fetch(`${base}/ServiceProviderConfig`);
  const off = { supported: false };
  expect([res.status, await res.json()]).toEqual([
    200,
    {
      schemas: ["urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig"],
      patch: off,
      bulk: { ...off, maxOperations: 0, maxPayloadSize: 0 },
      filter: { supported: true, maxResults: 1000 },
      changePassword: off,
      sort: off,
      etag: off,
      authenticationSchemes: [
        { type: "oauthbearertoken", name: "Bearer token", description: "The token from auth.scim.token" },
      ],
      meta: { resourceType: "ServiceProviderConfig", location: `${base}/ServiceProviderConfig` },
    },
  ]);
  for (const path of ["Schemas", "ResourceTypes"]) expect((await fetch(`${base}/${path}`)).status).toBe(401);
});

test("/Schemas and /ResourceTypes list all there is, whatever is asked, and give one by its id", async () => {
  const { send } = rig();
  const [schemas, types] = [await send("GET", "/Schemas"), await send("GET", "/ResourceTypes")];
  expect([schemas.body.totalResults, types.body.totalResults]).toEqual([5, 2]);
  for (const all of [schemas, types]) {
    expect(all.raw).toMatchObject({ schemas: [LIST], itemsPerPage: all.body.Resources.length });
    for (const one of all.body.Resources) {
      expect([one.name, one.description]).toEqual([expect.stringMatching(/./), expect.stringMatching(/./)]);
      const { location } = v.parse(v.looseObject({ meta: v.looseObject({ location: v.string() }) }), one).meta;
      expect((await send("GET", location)).raw).toEqual(one);
    }
  }
  expect((await send("GET", "/Schemas?count=1&startIndex=4&sortBy=id")).raw).toEqual(schemas.raw);
  expect(schemas.body.Resources.filter((s) => s.id.includes(":api:messages:"))).toEqual([]);
  for (const type of types.body.Resources)
    expect((await send("GET", `/Schemas/${String(type.schema)}`)).raw).toMatchObject({ id: type.schema });
  for (const path of ["/Schemas", "/ResourceTypes", "/ServiceProviderConfig"])
    expect((await send("GET", `${path}?filter=id eq "x"`)).status).toBe(403);
  expect((await send("GET", "/Schemas/urn:nope")).status).toBe(404);
});

test("each schema is whole: complex attributes name their parts and no uniqueness, and answers hold what theirs says", async () => {
  const { send, add, group } = rig();
  type Attribute = { name: string; type: string; subAttributes?: Attribute[]; uniqueness?: string; required?: boolean };
  const Attributes: v.GenericSchema<unknown, Attribute> = v.looseObject({
    name: v.string(),
    type: v.string(),
    multiValued: v.boolean(),
    description: v.string(),
    mutability: v.string(),
    returned: v.string(),
    required: v.boolean(),
    uniqueness: v.optional(v.string()),
    subAttributes: v.optional(v.array(v.lazy(() => Attributes))),
  });
  const Schema = v.looseObject({ id: v.string(), attributes: v.array(Attributes) });
  const all = new Map((await send("GET", "/Schemas")).body.Resources.map((s) => [s.id, v.parse(Schema, s).attributes]));
  const walk = (a: Attribute) => {
    if (a.type === "complex")
      expect([a.name, a.uniqueness, a.subAttributes?.length]).toEqual([a.name, undefined, expect.any(Number)]);
    a.subAttributes?.forEach(walk);
  };
  for (const attributes of all.values()) attributes.forEach(walk);
  // RFC 7643 §3.1: these belong to every resource, and to no schema.
  const COMMON = new Set(["schemas", "id", "externalId", "meta"]);
  const lena = await add("lena");
  const answers = [
    await send("GET", `/Users/${lena}`),
    await send("GET", `/Groups/${await group("family", [lena])}`),
    await send("GET", "/ServiceProviderConfig"),
    await send("GET", "/ResourceTypes/User"),
    await send("GET", `/Schemas/${USER}`),
  ];
  for (const { raw } of answers) {
    const { schemas, ...rest } = v.parse(v.looseObject({ schemas: v.tuple([v.string()]) }), raw);
    const attributes = all.get(schemas[0]) ?? [];
    const named = new Set(attributes.map((a) => a.name));
    expect(Object.keys(rest).filter((k) => !COMMON.has(k) && !named.has(k))).toEqual([]);
    expect(attributes.filter((a) => a.required && !(a.name in rest)).map((a) => a.name)).toEqual([]);
  }
});

// ---- who they are here ---------------------------------------------------------

test("someone new is made with no way in but the provider's sign-in, which then finds them", async () => {
  const { add, person, signIn, owner } = rig();
  owner();
  const id = await add("Lena@halden.example", { externalId: "u-1" });
  expect(person("Lena")).toMatchObject({ role: "viewer", active: true, passwordHash: null });
  expect(signIn("u-1")).toMatchObject({ kind: "in", created: false, user: { name: "Lena" } });
  expect(signIn("U-1")).toMatchObject({ kind: "in", created: true });
  expect(logged("user made")).toMatchObject([
    { level: "info", "user.name": "Lena", issuer: ISSUER, via: "scim", scim_id: id },
  ]);
});

test("an externalId that signs in here takes that account over, history and all; a name or another issuer never does", async () => {
  const { db, send, add, person, signIn, owner } = rig();
  owner();
  const lena = signIn("u-1").user?.id ?? 0;
  db.$client.run("INSERT INTO watch (user_id, imdb_id, key, position) VALUES (?, 'tt0000001', 'movie', 42)", [lena]);
  unwrap(updateUser(db, lena, { role: "manager" }));
  const session = unwrap(createSession(db, lena, day));
  unwrap(signInIdentity(db, { issuer: "https://other.example", subject: "u-2", name: "omar" }));

  await add("somebody", { externalId: "u-1" });
  expect(unwrap(listUsers(db)).map((u) => u.name)).toEqual(["boss", "omar", "u-1"]);
  expect(person("u-1")).toMatchObject({ id: lena, role: "manager", active: true });
  expect(unwrap(getSession(db, session))?.user.id).toBe(lena);
  expect(logged("user taken over by the provider")).toHaveLength(1);

  await add("omar", { externalId: "u-2" });
  await add("boss", { externalId: "u-3" });
  expect(unwrap(listUsers(db)).map((u) => [u.name, u.role])).toEqual(
    expect.arrayContaining([
      ["boss", "owner"],
      ["boss2", "viewer"],
      ["omar", "viewer"],
      ["omar2", "viewer"],
    ]),
  );
  expect((await send("GET", "/Users")).body.totalResults).toBe(3);
});

test("externalId that comes later ties them to that sign-in, unless it is somebody else's; then it is for good", async () => {
  const { send, signIn, person, db } = rig();
  const { id } = (await send("POST", "/Users", { userName: "lena" })).body;
  const put = (more: Record<string, unknown>) => send("PUT", `/Users/${id}`, { userName: "lena", ...more });
  signIn("theirs");
  expect(said(await put({ externalId: "theirs" }))).toEqual([409, "uniqueness"]);
  expect((await put({ externalId: "u-1" })).raw).toMatchObject({ externalId: "u-1" });
  expect(signIn("u-1").user?.id).toBe(person("lena")?.id);
  // Left out, it stays; another one would hand the account to somebody else.
  expect((await put({})).raw).toMatchObject({ externalId: "u-1" });
  expect(said(await put({ externalId: "u-2" }))).toEqual([400, "mutability"]);
  expect(signIn("u-1").user?.id).toBe(person("lena")?.id);

  // One who linked an account there themselves meanwhile.
  const omar = (await send("POST", "/Users", { userName: "omar" })).body.id;
  unwrap(linkIdentity(db, person("omar")?.id ?? 0, { issuer: ISSUER, subject: "o-1" }));
  const later = (externalId: string) => send("PUT", `/Users/${omar}`, { userName: "omar", externalId });
  expect(said(await later("o-2"))).toEqual([409, "uniqueness"]);
  expect(said(await send("POST", "/Users", { userName: "x", externalId: "o-1" }))).toEqual([409, "uniqueness"]);
  expect((await later("o-1")).status).toBe(200);
});

test("externalId that comes later is no way into an account an owner has given a password or a role since", async () => {
  const { db, send, person, signIn, owner } = rig();
  owner();
  for (const [name, given] of [
    ["lena", { passwordHash: "x" }],
    ["omar", { role: "owner" as const }],
  ] as const) {
    const { id } = (await send("POST", "/Users", { userName: name })).body;
    unwrap(updateUser(db, person(name)?.id ?? 0, given));
    const put = await send("PUT", `/Users/${id}`, { userName: name, externalId: `mine-${name}` });
    expect(said(put)).toEqual([409, "uniqueness"]);
    expect(signIn(`mine-${name}`).user?.id).not.toBe(person(name)?.id);
  }
  // Where groups give the role, it is the provider's own.
  const grouped = rig({ scim: ROLES });
  grouped.owner();
  const { id } = (await grouped.send("POST", "/Users", { userName: "ines" })).body;
  await grouped.group("crew", [id]);
  expect((await grouped.send("PUT", `/Users/${id}`, { userName: "ines", externalId: "i-1" })).status).toBe(200);
  expect(grouped.signIn("i-1")).toMatchObject({ kind: "in", user: { name: "ines", role: "manager" } });
});

test("a role lost while off is lost: whoever turns them on by hand gives back no more than the least", async () => {
  const { db, send, add, group, person, owner } = rig({ scim: ROLES });
  owner();
  const id = await add("lena");
  const admins = await group("admins", [id]);
  await send("PUT", `/Groups/${admins}`, { displayName: "admins", members: [] });
  await send("DELETE", `/Users/${id}`);
  const back = unwrap(updateUser(db, person("lena")?.id ?? 0, { turn: { on: ["provider", "groups"] } }));
  expect(back).toMatchObject({ role: "viewer", active: true });
});

test("linking goes by the groups the provider has sent, too, where those decide", async () => {
  const { config, db, send, group, person } = rig({ scim: ROLES });
  const { id } = (await send("POST", "/Users", { userName: "lena" })).body;
  await group("crew", [id]);
  const link = { issuer: ISSUER, subject: "l-1", role: "viewer" as const, scimRole: scimRoleOf(config) };
  expect(unwrap(linkIdentity(db, person("lena")?.id ?? 0, link))).toMatchObject({
    kind: "linked",
    user: { role: "manager" },
  });
});

test("active false and DELETE put someone out at once, password included; sent again they are back, under a new id", async () => {
  const { db, send, add, person, signIn, owner } = rig();
  owner();
  const id = await add("lena");
  const lena = person("lena")?.id ?? 0;
  const passwordHash = await Bun.password.hash("correct horse", { algorithm: "bcrypt", cost: 4 });
  unwrap(updateUser(db, lena, { passwordHash }));
  db.$client.run("INSERT INTO watch (user_id, imdb_id, key, position) VALUES (?, 'tt0000001', 'movie', 42)", [lena]);
  const inside = () => unwrap(createSession(db, lena, day));
  const session = inside();
  await send("PUT", `/Users/${id}`, { userName: "lena", active: false });
  expect([unwrap(getSession(db, session)), signIn("x-lena").kind]).toEqual([undefined, "off"]);
  expect(logged("turned off")).toMatchObject([{ level: "info", "user.name": "lena", by: "provider", via: "scim" }]);
  await send("PUT", `/Users/${id}`, { userName: "lena", active: true });
  expect(signIn("x-lena").kind).toBe("in");

  const later = inside();
  expect((await send("DELETE", `/Users/${id}`)).text).toBe("");
  expect([unwrap(getSession(db, later)), signIn("x-lena").kind]).toEqual([undefined, "off"]);
  expect((await send("GET", '/Users?filter=userName eq "lena"')).body.totalResults).toBe(0);

  const again = await add("lena");
  expect(again).not.toBe(id);
  expect((await send("GET", `/Users/${id}`)).status).toBe(404);
  const back = unwrap(getUser(db, lena));
  expect([back?.active, await verifyPassword("correct horse", back?.passwordHash ?? "")]).toEqual([true, true]);
  expect(db.$client.query("SELECT position FROM watch WHERE user_id = ?").all(lena)).toEqual([{ position: 42 }]);
  expect(unwrap(listUsers(db))).toHaveLength(2);
});

test("whom an owner turned off stays off, whatever the provider says, and the provider is told its own word back", async () => {
  const { db, send, person, signIn, owner } = rig({ scim: ROLES });
  owner();
  signIn("lena", "viewer");
  unwrap(updateUser(db, person("lena")?.id ?? 0, { turn: { off: "owner" } }));
  const made = await send("POST", "/Users", { userName: "lena", externalId: "lena", active: true });
  expect(made.raw).toMatchObject({ active: true });
  await send("POST", "/Groups", { displayName: "crew", members: [{ value: made.body.id }] });
  expect(person("lena")).toMatchObject({ active: false, offBy: ["owner"], role: "manager" });
  expect(signIn("lena").kind).toBe("off");
});

test("the last owner is not turned off or removed: 403 with the reason, and nothing of the request is done", async () => {
  const { send, person, signIn, db } = rig();
  signIn("ines");
  db.$client.run("UPDATE users SET role = 'owner'");
  const post = await send("POST", "/Users", { userName: "ines", externalId: "ines", active: false });
  expect([post.status, post.body.detail]).toEqual([403, expect.stringContaining("last owner")]);
  expect((await send("GET", "/Users")).body.totalResults).toBe(0);
  const { id } = (await send("POST", "/Users", { userName: "ines", externalId: "ines" })).body;
  expect((await send("PUT", `/Users/${id}`, { userName: "changed", active: false })).status).toBe(403);
  expect((await send("DELETE", `/Users/${id}`)).status).toBe(403);
  const why = expect.stringContaining("last owner");
  expect(logged("scim change refused")).toMatchObject([
    { level: "warn", why },
    { level: "warn", why, scim_id: id },
    { level: "warn", why, scim_id: id },
  ]);
  expect((await send("GET", `/Users/${id}`)).raw).toMatchObject({ userName: "ines", active: true });
  expect(person("ines")).toMatchObject({ active: true, role: "owner" });
});

// ---- groups --------------------------------------------------------------------

test("members are users, by the id they have here; each once, and an empty group says so", async () => {
  const { send, add, group, base } = rig();
  const [lena, omar] = [await add("lena"), await add("omar")];
  const family = await group("family", [lena, lena, omar]);
  const member = (value: string) => ({ value, $ref: `${base}/Users/${value}`, type: "User" });
  const got = await send("GET", `/Groups/${family}`);
  expect(got.raw).toMatchObject({ members: [lena, omar].toSorted().map(member) });
  for (const { $ref } of v.parse(v.looseObject({ members: v.array(v.looseObject({ $ref: v.string() })) }), got.raw)
    .members)
    expect((await send("GET", $ref)).status).toBe(200);
  for (const members of [
    [{ value: "x-lena" }],
    [{ value: family }],
    [{ value: lena, type: "Group" }],
    [{}],
    ["x"],
    "x",
  ]) {
    const r = await send("PUT", `/Groups/${family}`, { displayName: "family", members });
    expect([members, said(r)]).toEqual([members, [400, "invalidValue"]]);
  }
  expect(
    (await send("PUT", `/Groups/${family}`, { displayName: "f", members: [{ value: "nope" }] })).body.detail,
  ).toContain("nope");
  expect((await send("GET", `/Groups/${family}`)).raw).toEqual(got.raw);
  const empty = await send("PUT", `/Groups/${family}`, {
    displayName: "family",
    members: [{ VALUE: omar, TYPE: "user" }],
  });
  expect(empty.raw).toMatchObject({ members: [member(omar)] });
  for (const members of [undefined, null, []])
    expect((await send("PUT", `/Groups/${family}`, { displayName: "family", members })).raw).toMatchObject({
      members: [],
    });
});

test("someone removed is out of their groups, which have changed by it", async () => {
  setSystemTime(new Date("2027-01-01T00:00:00Z"));
  const { send, add, group } = rig();
  const lena = await add("lena");
  const family = await group("family", [lena]);
  setSystemTime(new Date("2027-01-02T00:00:00Z"));
  await send("DELETE", `/Users/${lena}`);
  expect((await send("GET", `/Groups/${family}`)).raw).toMatchObject({
    members: [],
    meta: { lastModified: "2027-01-02T00:00:00Z" },
  });
});

test("a user says nothing about their groups, and cannot be put in one from their own side", async () => {
  const { send, add, group } = rig();
  const lena = await add("lena");
  const family = await group("family", []);
  const put = await send("PUT", `/Users/${lena}`, { userName: "lena", groups: [{ value: family }] });
  expect(put.raw).not.toHaveProperty("groups");
  expect((await send("GET", `/Groups/${family}`)).raw).toMatchObject({ members: [] });
});

test("roles: membership decides at once, the highest match wins, no match turns off; sign-in groups are not looked at", async () => {
  const { send, add, group, person, signIn, owner, db } = rig({
    scim: ROLES,
    oidc: { viewer_groups: ["elsewhere"] },
  });
  owner();
  const id = await add("lena");
  const is = () => [person("lena")?.role, person("lena")?.active];
  // Sent, but in no group yet.
  expect([is(), signIn("x-lena", "owner").kind]).toEqual([["viewer", false], "refused"]);
  const [family, crew] = [await group("family", [id]), await group("crew", [])];
  expect(is()).toEqual(["viewer", true]);
  const put = (groupId: string, displayName: string, members: string[]) =>
    send("PUT", `/Groups/${groupId}`, { displayName, members: members.map((value) => ({ value })) });
  await put(crew, "crew", [id]);
  expect(is()).toEqual(["manager", true]);
  expect(signIn("x-lena", null)).toMatchObject({ kind: "in", user: { role: "manager" } });
  expect(signIn("x-lena", "owner")).toMatchObject({ kind: "in", user: { role: "manager" } });
  await put(crew, "Crew", [id]);
  expect(is()).toEqual(["viewer", true]);
  await put(crew, "admins", [id]);
  expect(is()).toEqual(["owner", true]);
  const session = unwrap(createSession(db, person("lena")?.id ?? 0, day));
  expect((await send("DELETE", `/Groups/${crew}`)).status).toBe(204);
  expect(is()).toEqual(["viewer", true]);
  expect(unwrap(getSession(db, session))?.user.role).toBe("viewer");
  await put(family, "family", []);
  expect([is(), unwrap(getSession(db, session))]).toEqual([["viewer", false], undefined]);
  expect(
    notable()
      .filter((l) => /role|turned/.test(l.msg))
      .map((l) => [l.msg, l.from, l.to, l.by]),
  ).toEqual([
    ["turned off", undefined, undefined, "groups"],
    ["turned on", undefined, undefined, "groups"],
    ["role changed", "viewer", "manager", undefined],
    ["role changed", "manager", "viewer", undefined],
    ["role changed", "viewer", "owner", undefined],
    ["role changed", "owner", "viewer", undefined],
    ["turned off", undefined, undefined, "groups"],
  ]);
  // Whom the provider has not sent goes by what they say at sign-in.
  expect(signIn("omar", "viewer").kind).toBe("in");
  expect(signIn("omar", null).kind).toBe("refused");
});

test("roles: without groups in auth.scim, groups change nobody", async () => {
  const { add, group, person, signIn, db } = rig();
  const id = await add("lena");
  unwrap(updateUser(db, person("lena")?.id ?? 0, { role: "manager" }));
  await group("admins", [id]);
  expect(person("lena")).toMatchObject({ role: "manager", active: true });
  // What they say at sign-in still counts, but does not undo what SCIM said.
  expect(signIn("x-lena", "viewer")).toMatchObject({ kind: "in", user: { role: "viewer" } });
});

test("roles: a sign-in with the right group does not let in whom the provider turned off", async () => {
  const { send, add, signIn, owner } = rig();
  owner();
  const id = await add("lena");
  await send("PUT", `/Users/${id}`, { userName: "lena", active: false });
  expect(signIn("x-lena", "owner").kind).toBe("off");
  await send("DELETE", `/Users/${id}`);
  expect(signIn("x-lena", "owner").kind).toBe("off");
});

test("roles: a linked account is lowered or shut out by its groups, never raised", async () => {
  const { send, group, person, owner, db } = rig({ scim: ROLES });
  owner();
  const { id } = unwrap(createUser(db, { name: "omar", role: "manager", passwordHash: "x" }));
  unwrap(linkIdentity(db, id, { issuer: ISSUER, subject: "o-1" }));
  const sent = (await send("POST", "/Users", { userName: "omar", externalId: "o-1" })).body.id;
  const is = () => [person("omar")?.role, person("omar")?.active];
  expect(is()).toEqual(["manager", false]);
  const admins = await group("admins", [sent]);
  expect(is()).toEqual(["manager", true]);
  await group("family", [sent]);
  await send("DELETE", `/Groups/${admins}`);
  expect(is()).toEqual(["viewer", true]);
  await group("admins", [sent]);
  expect(is()).toEqual(["viewer", true]);
});

test("roles: the last owner stays one, with a warning, and the group is changed all the same", async () => {
  const { send, group, person, signIn, db } = rig({ scim: ROLES });
  signIn("ines");
  db.$client.run("UPDATE users SET role = 'owner'");
  const id = (await send("POST", "/Users", { userName: "ines", externalId: "ines" })).body.id;
  const admins = await group("admins", [id]);
  lines.splice(0);
  const put = await send("PUT", `/Groups/${admins}`, { displayName: "admins", members: [] });
  expect([put.status, put.raw]).toEqual([200, expect.objectContaining({ members: [] })]);
  expect(person("ines")).toMatchObject({ role: "owner", active: true });
  expect(logged("last owner kept")).toMatchObject([{ level: "warn", "user.name": "ines" }]);
  // A sync that finds it so again says nothing.
  lines.splice(0);
  await send("PUT", `/Users/${id}`, { userName: "ines", active: true });
  expect(notable()).toEqual([]);
  expect(signIn("ines")).toMatchObject({ kind: "in", kept: true });
});

test("roles: what the groups give is changed in the config, and holds from the next start", async () => {
  const first = rig({ scim: ROLES });
  first.owner();
  await first.group("crew", [await first.add("lena")]);
  expect(first.person("lena")?.role).toBe("manager");
  lines.splice(0);
  const second = rig({ db: first.db, scim: { owner_groups: ["crew"] } });
  expect(second.person("lena")?.role).toBe("owner");
  expect(logged("role changed")).toMatchObject([{ from: "manager", to: "owner", via: "scim" }]);
  rig({ db: first.db, scim: { owner_groups: ["others"] } });
  expect(second.person("lena")).toMatchObject({ active: false });
});

test("groups in auth.scim only: whom the provider has not sent does not get in, and nothing about them changes", async () => {
  const { db, config, owner, person, signIn, add, group } = rig({ scim: ROLES });
  const before = () => ["users", "identities", "sessions"].map((t) => db.$client.query(`SELECT * FROM ${t}`).all());
  owner();
  const known = unwrap(signInIdentity(db, { issuer: ISSUER, subject: "omar", name: "omar" })).user?.id ?? 0;
  const local = unwrap(createUser(db, { name: "carl", role: "viewer", passwordHash: "x" })).id;
  unwrap(createSession(db, known, day));
  const rows = before();
  const link = (id: number, subject: string) =>
    unwrap(linkIdentity(db, id, { issuer: ISSUER, subject, scimRole: scimRoleOf(config) })).kind;
  expect([signIn("stranger").kind, signIn("omar").kind, link(local, "c-1")]).toEqual(["unsent", "unsent", "unsent"]);
  expect(before()).toEqual(rows);
  // The last owner is not kept out, by a sign-in or by linking.
  expect(link(person("boss")?.id ?? 0, "b-1")).toBe("linked");
  expect(signIn("b-1")).toMatchObject({ kind: "in", kept: true, user: { name: "boss", role: "owner" } });
  // Sent, membership decides; and groups at sign-in, where auth.oidc has them.
  await group("crew", [await add("omar", { externalId: "omar" })]);
  expect(signIn("omar")).toMatchObject({ kind: "in", user: { id: known, role: "manager" } });
  expect(signIn("kim", "viewer").kind).toBe("in");
  expect(signIn("lee", null).kind).toBe("refused");
});

test("the lists added once everyone is sent, and a restart: whoever is in a listed group stays signed in, TV too", async () => {
  const first = rig();
  first.owner();
  // Here before the provider sent anyone: one who signs in there, and one with a linked account.
  const lena = first.signIn("x-lena").user?.id ?? 0;
  const omar = unwrap(createUser(first.db, { name: "omar", role: "manager", passwordHash: "x" })).id;
  unwrap(linkIdentity(first.db, omar, { issuer: ISSUER, subject: "x-omar" }));
  const kim = first.signIn("x-kim").user?.id ?? 0;
  const token = async (at: string, fields: Record<string, string>) => {
    const res = await fetch(`${at}/oauth/token`, { method: "POST", body: new URLSearchParams(fields) });
    return {
      status: res.status,
      ...v.parse(v.looseObject({ refresh_token: v.optional(v.string(), "") }), await res.json()),
    };
  };
  const hold = async (id: number) => {
    const res = await fetch(`${first.origin}/oauth/device_authorization`, {
      method: "POST",
      body: new URLSearchParams({ client_id: "skoop-tv" }),
    });
    const asked = v.parse(v.object({ device_code: v.string(), user_code: v.string() }), await res.json());
    unwrap(decideDeviceCode(first.db, asked.user_code.replace("-", ""), id, true));
    const { refresh_token } = await token(first.origin, {
      grant_type: DEVICE_GRANT,
      client_id: "skoop-tv",
      device_code: asked.device_code,
    });
    return { session: unwrap(createSession(first.db, id, day)), tv: refresh_token };
  };
  const held = [await hold(lena), await hold(omar), await hold(kim)];
  const sent = [await first.add("x-lena", { externalId: "x-lena" }), await first.add("omar"), await first.add("kim")];
  await first.group("family", sent.slice(0, 1));
  await first.group("crew", sent.slice(1, 2));

  const second = rig({ db: first.db, scim: ROLES });
  const works = await Promise.all(
    held.map(async ({ session, tv }) => [
      unwrap(getSession(first.db, session)) !== undefined,
      (await token(second.origin, { grant_type: "refresh_token", client_id: "skoop-tv", refresh_token: tv })).status,
    ]),
  );
  // Kim is in no listed group.
  expect(works).toEqual([
    [true, 200],
    [true, 200],
    [false, 400],
  ]);
  expect(second.person("omar")).toMatchObject({ role: "manager", active: true });
});

test("what another issuer's provider sent is not there for this one", async () => {
  const first = rig({ scim: ROLES });
  const id = await first.add("lena");
  const crew = await first.group("crew", [id]);
  const second = rig({ db: first.db, scim: ROLES, oidc: { issuer: "https://new.example" } });
  for (const path of [`/Users/${id}`, `/Groups/${crew}`]) {
    expect((await second.send("GET", path)).status).toBe(404);
    expect((await second.send("DELETE", path)).status).toBe(404);
  }
  expect((await second.send("GET", "/Users")).body.totalResults).toBe(0);
  const mixed = await second.send("POST", "/Groups", { displayName: "crew", members: [{ value: id }] });
  expect(said(mixed)).toEqual([400, "invalidValue"]);
  // The same subject at another issuer is somebody else.
  await second.add("lena");
  expect(
    unwrap(listUsers(first.db))
      .map((u) => u.name)
      .toSorted(),
  ).toEqual(["lena", "lena2"]);
});

test("a sync that changes nothing writes nothing: no later lastModified, nobody signed out, nothing above debug", async () => {
  setSystemTime(new Date("2027-01-01T00:00:00Z"));
  const { db, send, add, group, person, owner } = rig({ scim: ROLES });
  owner();
  const id = await add("lena");
  const crew = await group("crew", [id], { externalId: "g-1" });
  const session = unwrap(createSession(db, person("lena")?.id ?? 0, day));
  const all = () =>
    ["users", "identities", "sessions", "scim_users", "scim_groups", "scim_members"].map((t) =>
      db.$client.query(`SELECT * FROM ${t}`).all(),
    );
  const [before, answers] = [all(), [await send("GET", `/Users/${id}`), await send("GET", `/Groups/${crew}`)]];
  setSystemTime(new Date("2027-01-01T01:00:00Z"));
  lines.splice(0);
  const again = [
    await send("PUT", `/Users/${id}`, {
      schemas: [USER],
      userName: "lena",
      externalId: "x-lena",
      active: true,
      displayName: "Lena",
      emails: [{ value: "lena@halden.example" }],
    }),
    await send("PUT", `/Groups/${crew}`, { displayName: "crew", externalId: "g-1", members: [{ value: id }] }),
  ];
  expect(again.map((r) => r.raw)).toEqual(answers.map((r) => r.raw));
  expect(all()).toEqual(before);
  expect(unwrap(getSession(db, session))?.user.name).toBe("lena");
  expect(notable()).toEqual([]);
});

test("unlinking is refused for someone the provider has sent: they could come back as somebody it cannot turn off", async () => {
  const { db, send, origin } = rig();
  const passwordHash = await Bun.password.hash("correct horse", { algorithm: "argon2id", memoryCost: 8, timeCost: 1 });
  const { id } = unwrap(createUser(db, { name: "omar", role: "viewer", passwordHash }));
  unwrap(linkIdentity(db, id, { issuer: ISSUER, subject: "o-1" }));
  const session = unwrap(createSession(db, id, day));
  const unlink = async () => {
    const res = await fetch(`${origin}/oauth/oidc/unlink`, {
      method: "POST",
      headers: { "sec-fetch-site": "same-origin", cookie: `skoop_as=${session}`, "content-type": "application/json" },
      body: JSON.stringify({ password: "correct horse" }),
    });
    return [res.status, res.status === 204 ? undefined : (await res.json()).code];
  };
  const sent = (await send("POST", "/Users", { userName: "omar", externalId: "o-1" })).body.id;
  expect(await unlink()).toEqual([409, "managed"]);
  db.$client.run("DELETE FROM scim_users WHERE id = ?", [sent]);
  expect(await unlink()).toEqual([204, undefined]);
});

test("a body in many parts, or of many members, keeps nobody waiting", async () => {
  const { send, base } = rig();
  const parts = new ReadableStream<Uint8Array>({
    pull: (c) => {
      c.enqueue(new Uint8Array(64 * 1024).fill(32));
    },
  });
  const endless = await fetch(`${base}/Users`, {
    method: "POST",
    headers: { authorization: `Bearer ${TOKEN}` },
    body: parts,
  });
  expect(endless.status).toBe(413);
  const start = performance.now();
  const members = Array.from({ length: 80_000 }, () => ({ value: "x" }));
  expect(said(await send("POST", "/Groups", { displayName: "g", members }))).toEqual([413, undefined]);
  expect(said(await send("POST", "/Groups", { displayName: "g", members: members.slice(0, 60_000) }))).toEqual([
    400,
    "invalidValue",
  ]);
  expect(said(await send("POST", "/Users", `{"userName":${"[".repeat(500_000)}`))).toEqual([400, "invalidSyntax"]);
  expect(performance.now() - start).toBeLessThan(3000);
});
