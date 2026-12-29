import { expect, test } from "bun:test";
import { OFF_REASONS, type Role } from "@skoop/contract";
import { userNameFrom } from "../auth";
import "../test";
import { ok } from "@skoop/std/result";
import {
  openDb,
  createUser,
  hasOwner,
  createSession,
  createPasswordSession,
  inSession,
  getUserByName,
  signInIdentity,
  linkIdentity,
  identityOf,
  getSession,
  insertToken,
  setRefresh,
  getTokenByRefresh,
  insertCode,
  getCode,
  revokeFamily,
  scopesOf,
  hasScope,
  insertDeviceCode,
  pendingDeviceCodes,
  getDeviceCodeByUserCode,
  decideDeviceCode,
  pollDeviceCode,
  deleteDeviceCode,
  setTokenDevice,
  listDeviceSessions,
  revokeOwnFamily,
  revokeDeviceFamilies,
  listAppGrants,
  revokeAppGrants,
  resetOwnerPassword,
  revokeUserAuth,
  revokeToken,
  deleteUser,
  updateUser,
  getUser,
  listUsers,
  getCode as codeOf,
  annotateCode,
  registerClient,
  getRegisteredClient,
  markClientUsed,
  type Db,
} from "../index";

// A token follows from the code that opened its family.
const code = (db: Db, id: string, userId: number, o: { clientId?: string; scope?: string } = {}) =>
  insertCode(db, {
    code: id,
    clientId: o.clientId ?? "skoop-web",
    userId,
    scope: o.scope ?? "library:read",
    redirectUri: null,
    codeChallenge: null,
    codeChallengeMethod: null,
    nonce: null,
    authTime: null,
    maxAge: null,
    expiresAt: Temporal.Now.instant().add({ hours: 720 }),
  })._unsafeUnwrap();

test("auth tables and queries round-trip", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  expect(hasOwner(db)._unsafeUnwrap()).toBe(false);
  const u = createUser(db, { name: "elias", role: "owner" })._unsafeUnwrap();
  const raw = createSession(db, u.id, Temporal.Duration.from({ days: 1 }))._unsafeUnwrap();
  expect(getSession(db, raw)._unsafeUnwrap()?.user.name).toBe("elias");
  expect(getSession(db, "nope")._unsafeUnwrap()).toBeUndefined();
  const t = Temporal.Now.instant().add({ minutes: 15 });
  code(db, "c1", u.id);
  insertToken(db, {
    id: "a1",
    refreshId: null,
    clientId: "skoop-web",
    userId: u.id,
    scope: "library:read",
    codeId: "c1",
    accessExpiresAt: t,
    refreshExpiresAt: null,
  })._unsafeUnwrap();
  setRefresh(db, "a1", "r1", t)._unsafeUnwrap();
  const byRefresh = getTokenByRefresh(db, "r1")._unsafeUnwrap();
  expect(byRefresh?.user?.role).toBe("owner");
  expect(byRefresh?.refreshId).not.toBe("r1");
  const byCode = getCode(db, "c1")._unsafeUnwrap();
  expect(byCode?.user.name).toBe("elias");
  expect(byCode?.code).not.toBe("c1");
  revokeFamily(db, "c1")._unsafeUnwrap();
  expect(getTokenByRefresh(db, "r1")._unsafeUnwrap()?.revokedAt).not.toBeNull();
  expect(hasScope(scopesOf("viewer").join(" "), "downloads:write")).toBe(false);
  expect(hasScope(scopesOf("manager").join(" "), "downloads:write")).toBe(true);
});

test("device codes: approve, poll, expire", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const u = createUser(db, { name: "elias", role: "owner" })._unsafeUnwrap();
  const soon = Temporal.Now.instant().add({ minutes: 10 });
  insertDeviceCode(db, {
    deviceCode: "dev1",
    userCode: "ABCD2345",
    clientId: "skoop-tv",
    scope: "watch",
    expiresAt: soon,
    device: { id: "box-1", name: "Living room", model: "Google TV Streamer" },
  })._unsafeUnwrap();
  expect(
    pendingDeviceCodes(db)
      ._unsafeUnwrap()
      .map((c) => c.userCode),
  ).toEqual(["ABCD2345"]);
  expect(getDeviceCodeByUserCode(db, "ABCD2345")._unsafeUnwrap()?.clientId).toBe("skoop-tv");
  const first = pollDeviceCode(db, "dev1")._unsafeUnwrap();
  expect(first?.state).toBe("pending");
  expect(first?.lastPollAt).toBeNull();
  expect(first?.user).toBeNull();
  expect(pollDeviceCode(db, "dev1")._unsafeUnwrap()?.lastPollAt).not.toBeNull();
  expect(decideDeviceCode(db, "ABCD2345", u.id, true, "Bedroom")._unsafeUnwrap()).toBe(true);
  expect(decideDeviceCode(db, "ABCD2345", u.id, true)._unsafeUnwrap()).toBe(false);
  expect(getDeviceCodeByUserCode(db, "ABCD2345")._unsafeUnwrap()).toBeUndefined();
  const approved = pollDeviceCode(db, "dev1")._unsafeUnwrap();
  expect(approved?.state).toBe("approved");
  expect(approved?.user?.name).toBe("elias");
  expect(approved?.device).toEqual({ id: "box-1", name: "Bedroom", model: "Google TV Streamer" });
  deleteDeviceCode(db, "dev1")._unsafeUnwrap();
  expect(pollDeviceCode(db, "dev1")._unsafeUnwrap()).toBeUndefined();

  const past = Temporal.Now.instant().subtract({ minutes: 1 });
  insertDeviceCode(db, {
    deviceCode: "old",
    userCode: "OLD00000",
    clientId: "skoop-tv",
    scope: "",
    expiresAt: past,
    device: null,
  })._unsafeUnwrap();
  expect(getDeviceCodeByUserCode(db, "OLD00000")._unsafeUnwrap()).toBeUndefined();
  expect(decideDeviceCode(db, "OLD00000", u.id, false)._unsafeUnwrap()).toBe(false);
  insertDeviceCode(db, {
    deviceCode: "new",
    userCode: "NEW00000",
    clientId: "skoop-tv",
    scope: "",
    expiresAt: soon,
    device: null,
  })._unsafeUnwrap();
  expect(pollDeviceCode(db, "old")._unsafeUnwrap()).toBeUndefined();
});

test("a TV's device follows its token family and only its owner can revoke it", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const u = createUser(db, { name: "elias", role: "owner" })._unsafeUnwrap();
  const other = createUser(db, { name: "guest", role: "viewer" })._unsafeUnwrap();
  const t = Temporal.Now.instant().add({ hours: 720 });
  const base = {
    refreshId: null,
    clientId: "skoop-tv",
    userId: u.id,
    scope: "watch",
    codeId: "fam",
    accessExpiresAt: t,
    refreshExpiresAt: null,
  };
  code(db, "fam", u.id);
  insertToken(db, { ...base, id: "t1" })._unsafeUnwrap();
  setRefresh(db, "t1", "r1", t)._unsafeUnwrap();
  setTokenDevice(db, "t1", { id: "box", name: "Living room" })._unsafeUnwrap();
  insertToken(db, { ...base, id: "t2" })._unsafeUnwrap();
  setRefresh(db, "t2", "r2", t)._unsafeUnwrap();
  expect(getTokenByRefresh(db, "r2")._unsafeUnwrap()?.device).toEqual({ id: "box", name: "Living room" });
  expect(listDeviceSessions(db, u.id, "skoop-tv")._unsafeUnwrap()).toMatchObject([
    { family: "fam", device: { name: "Living room" } },
  ]);
  expect(listDeviceSessions(db, other.id, "skoop-tv")._unsafeUnwrap()).toEqual([]);
  expect(revokeOwnFamily(db, other.id, "fam")._unsafeUnwrap()).toBe(false);
  expect(revokeOwnFamily(db, u.id, "fam")._unsafeUnwrap()).toBe(true);
  expect(listDeviceSessions(db, u.id, "skoop-tv")._unsafeUnwrap()).toEqual([]);
});

test("signing a TV in again replaces only that user's earlier sessions from the same device", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const u = createUser(db, { name: "elias", role: "owner" })._unsafeUnwrap();
  const other = createUser(db, { name: "guest", role: "viewer" })._unsafeUnwrap();
  const t = Temporal.Now.instant().add({ hours: 720 });
  const session = (id: string, userId: number, deviceId: string, clientId = "skoop-tv") => {
    code(db, id, userId);
    insertToken(db, {
      id,
      refreshId: null,
      clientId,
      userId,
      scope: "watch",
      codeId: id,
      accessExpiresAt: t,
      refreshExpiresAt: null,
    })._unsafeUnwrap();
    setRefresh(db, id, `r-${id}`, t)._unsafeUnwrap();
    setTokenDevice(db, id, { id: deviceId, name: "Living room" })._unsafeUnwrap();
  };
  session("old", u.id, "box");
  session("bedroom", u.id, "other-box");
  session("guest", other.id, "box");
  session("web", u.id, "box", "skoop-web");
  session("new", u.id, "box");

  revokeDeviceFamilies(db, u.id, "skoop-tv", "box", "new")._unsafeUnwrap();

  const families = (userId: number, clientId = "skoop-tv") =>
    listDeviceSessions(db, userId, clientId)
      ._unsafeUnwrap()
      .map((s) => s.family)
      .toSorted();
  expect(families(u.id)).toEqual(["bedroom", "new"]);
  expect(families(other.id)).toEqual(["guest"]);
  expect(families(u.id, "skoop-web")).toEqual(["web"]);
});

const APP = "https://client.example/mcp.json";
// Opens a family as the token endpoint does: a code, then its first token.
const grant = (
  db: Db,
  id: string,
  userId: number,
  o: { clientId?: string; scope?: string; resource?: string } = {},
) => {
  const clientId = o.clientId ?? APP;
  const t = Temporal.Now.instant().add({ hours: 720 });
  code(db, id, userId, { clientId, scope: o.scope });
  if (o.resource) annotateCode(db, id, { issuer: null, sid: null, resource: o.resource })._unsafeUnwrap();
  insertToken(db, {
    id,
    refreshId: null,
    clientId,
    userId,
    scope: o.scope ?? "library:read",
    codeId: id,
    accessExpiresAt: t,
    refreshExpiresAt: null,
  })._unsafeUnwrap();
  setRefresh(db, id, `r-${id}`, t)._unsafeUnwrap();
};

test("a user's third-party grants: one per client across its families, first-party clients left out", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const u = createUser(db, { name: "elias", role: "owner" })._unsafeUnwrap();
  const other = createUser(db, { name: "guest", role: "viewer" })._unsafeUnwrap();
  grant(db, "a", u.id, { resource: "http://h/mcp" });
  grant(db, "b", u.id, { scope: "library:read watch", resource: "http://h/api" });
  grant(db, "web", u.id, { clientId: "skoop-web" });
  grant(db, "tv", u.id, { clientId: "skoop-tv" });
  grant(db, "theirs", other.id);
  // A refresh: the family's next token in force, the one before revoked.
  const first = getTokenByRefresh(db, "r-a")._unsafeUnwrap();
  insertToken(db, {
    id: "a2",
    refreshId: null,
    clientId: APP,
    userId: u.id,
    scope: "library:read",
    codeId: "a",
    accessExpiresAt: Temporal.Now.instant().add({ hours: 1 }),
    refreshExpiresAt: null,
  })._unsafeUnwrap();
  setRefresh(db, "a2", "r-a2", Temporal.Now.instant().add({ hours: 720 }))._unsafeUnwrap();
  revokeToken(db, "a")._unsafeUnwrap();
  const refreshed = getTokenByRefresh(db, "r-a2")._unsafeUnwrap();
  expect(first?.grantedAt).toBeInstanceOf(Temporal.Instant);
  expect(refreshed?.grantedAt).toEqual(first?.grantedAt ?? null);

  const [app, ...rest] = listAppGrants(db, u.id)._unsafeUnwrap();
  expect(rest).toEqual([]);
  expect(app?.clientId).toBe(APP);
  expect(app?.resource.toSorted()).toEqual(["http://h/api", "http://h/mcp"]);
  expect(app?.scope.toSorted()).toEqual(["library:read", "watch"]);
  expect(app?.grantedAt).toEqual(first?.grantedAt ?? undefined);
  expect(app?.lastUsed).toEqual(refreshed?.createdAt);

  expect(revokeAppGrants(db, u.id, "skoop-web")._unsafeUnwrap()).toBe(false);
  expect(revokeAppGrants(db, other.id, APP)._unsafeUnwrap()).toBe(true);
  expect(listAppGrants(db, u.id)._unsafeUnwrap()).toHaveLength(1);
  expect(revokeAppGrants(db, u.id, APP)._unsafeUnwrap()).toBe(true);
  expect(listAppGrants(db, u.id)._unsafeUnwrap()).toEqual([]);
  expect(codeOf(db, "b")._unsafeUnwrap()?.revokedAt).not.toBeNull();
  expect(revokeAppGrants(db, u.id, APP)._unsafeUnwrap()).toBe(false);
  expect(listDeviceSessions(db, u.id, "skoop-tv")._unsafeUnwrap()).toHaveLength(1);
});

test("a new password ends every session, family and unredeemed code of that user and no one else's", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const u = createUser(db, { name: "elias", role: "owner" })._unsafeUnwrap();
  const other = createUser(db, { name: "guest", role: "viewer" })._unsafeUnwrap();
  const day = Temporal.Duration.from({ days: 1 });
  const mine = createSession(db, u.id, day)._unsafeUnwrap();
  const theirs = createSession(db, other.id, day)._unsafeUnwrap();
  grant(db, "web", u.id, { clientId: "skoop-web" });
  grant(db, "tv", u.id, { clientId: "skoop-tv" });
  grant(db, "app", u.id);
  grant(db, "guest-web", other.id, { clientId: "skoop-web" });

  revokeUserAuth(db, u.id)._unsafeUnwrap();

  expect(getSession(db, mine)._unsafeUnwrap()).toBeUndefined();
  expect(getSession(db, theirs)._unsafeUnwrap()?.user.name).toBe("guest");
  for (const id of ["web", "tv", "app"]) {
    expect(getTokenByRefresh(db, `r-${id}`)._unsafeUnwrap()).toBeUndefined();
    expect(codeOf(db, id)._unsafeUnwrap()?.revokedAt).not.toBeNull();
  }
  expect(getTokenByRefresh(db, "r-guest-web")._unsafeUnwrap()?.revokedAt).toBeNull();
});

test("deleting a user takes their sessions, codes and tokens with them", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const u = createUser(db, { name: "guest", role: "viewer" })._unsafeUnwrap();
  const raw = createSession(db, u.id, Temporal.Duration.from({ days: 1 }))._unsafeUnwrap();
  grant(db, "app", u.id);
  expect(deleteUser(db, u.id)._unsafeUnwrap()).toBe(true);
  expect(getSession(db, raw)._unsafeUnwrap()).toBeUndefined();
  expect(codeOf(db, "app")._unsafeUnwrap()).toBeUndefined();
  expect(getTokenByRefresh(db, "r-app")._unsafeUnwrap()).toBeUndefined();
});

test("a deleted user's id is not given again, one deleted before ids were random included", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  db.$client.run("INSERT INTO users (id, name, role) VALUES (1, 'elias', 'owner'), (2, 'gone', 'viewer')");
  expect(deleteUser(db, 2)._unsafeUnwrap()).toBe(true);
  const ids = ["a", "b", "c"].map((name) => {
    const { id } = createUser(db, { name, role: "viewer" })._unsafeUnwrap();
    expect(getUser(db, id)._unsafeUnwrap()?.name).toBe(name);
    expect(deleteUser(db, id)._unsafeUnwrap()).toBe(true);
    return id;
  });
  expect(new Set([1, 2, ...ids]).size).toBe(5);
  expect(ids.every((id) => Number.isSafeInteger(id))).toBe(true);
});

test("users are listed oldest first, by name when added in the same second", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  db.$client.run(
    "INSERT INTO users (id, name, role, created_at) VALUES (3, 'last', 'viewer', 30), (9, 'first', 'owner', 10), (5, 'b', 'viewer', 20), (7, 'a', 'viewer', 20)",
  );
  expect(
    listUsers(db)
      ._unsafeUnwrap()
      .map((u) => u.name),
  ).toEqual(["first", "a", "b", "last"]);
});

test("registered clients: a day-old one nobody used is pruned by the next registration, and the table has a cap", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const client = (id: string) => ({
    id,
    name: null,
    redirectUris: ["http://127.0.0.1/cb"],
    clientUri: null,
    logoUri: null,
  });
  expect(registerClient(db, client("dcr_old"), 2)._unsafeUnwrap()).toBe(true);
  expect(registerClient(db, client("dcr_used"), 2)._unsafeUnwrap()).toBe(true);
  markClientUsed(db, "dcr_used")._unsafeUnwrap();
  expect(registerClient(db, client("dcr_full"), 2)._unsafeUnwrap()).toBe(false);
  db.$client.run("UPDATE oauth_clients SET created_at = created_at - 25 * 3600");
  expect(registerClient(db, client("dcr_new"), 2)._unsafeUnwrap()).toBe(true);
  expect(getRegisteredClient(db, "dcr_old")._unsafeUnwrap()).toBeUndefined();
  expect(getRegisteredClient(db, "dcr_used")._unsafeUnwrap()?.usedAt).toBeInstanceOf(Temporal.Instant);
  expect(getRegisteredClient(db, "dcr_new")._unsafeUnwrap()?.redirectUris).toEqual(["http://127.0.0.1/cb"]);
});

test("identities: one person per issuer and subject, each compared as written", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const signIn = (issuer: string, subject: string) =>
    signInIdentity(db, { issuer, subject, name: "lena" })._unsafeUnwrap();
  const a = signIn("https://id.example", "Abc");
  expect(a).toMatchObject({ kind: "in", created: true, user: { name: "lena", role: "viewer", passwordHash: null } });
  expect(signIn("https://id.example", "Abc")).toMatchObject({ kind: "in", created: false, user: a.user });
  const others = [
    signIn("https://id.example", "abc"),
    signIn("https://id.example/", "Abc"),
    signIn("https://other.example", "Abc"),
  ];
  expect(others.map((o) => [o.kind === "in" && o.created, o.user?.name])).toEqual([
    [true, "lena2"],
    [true, "lena3"],
    [true, "lena4"],
  ]);
  expect(() =>
    db.$client.run("INSERT INTO identities (issuer, subject, user_id) VALUES ('https://id.example', 'Abc', ?)", [
      others[0]?.user?.id ?? 0,
    ]),
  ).toThrow("UNIQUE");
});

test("identities: a number that makes a taken name free, compared without case and within the length", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const long = "n".repeat(64);
  for (const name of ["LENA", "lena2", long]) createUser(db, { name, role: "viewer" })._unsafeUnwrap();
  const named = (name: string) =>
    signInIdentity(db, { issuer: "i", subject: crypto.randomUUID(), name })._unsafeUnwrap().user?.name;
  expect(named("lena")).toBe("lena3");
  expect(named(long)).toBe(`${"n".repeat(63)}2`);
});

const byGroups = (db: Db, subject: string, role: Role | null) =>
  signInIdentity(db, { issuer: "i", subject, name: subject, role })._unsafeUnwrap();
const offBy = (db: Db) =>
  Object.fromEntries(
    listUsers(db)
      ._unsafeUnwrap()
      .map((u) => [u.name, u.offBy]),
  );
const roles = (db: Db) =>
  Object.fromEntries(
    listUsers(db)
      ._unsafeUnwrap()
      .map((u) => [u.name, u.role]),
  );

test("groups: the role follows them at every sign-in, and without a match nobody is made", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  createUser(db, { name: "elias", role: "owner" })._unsafeUnwrap();
  expect(byGroups(db, "kai", null)).toEqual({ kind: "refused" });
  expect(byGroups(db, "lena", "manager")).toMatchObject({ kind: "in", created: true, user: { role: "manager" } });
  expect(byGroups(db, "lena", "viewer")).toMatchObject({ kind: "in", was: "manager", user: { role: "viewer" } });
  expect(byGroups(db, "lena", "owner")).toMatchObject({ kind: "in", was: "viewer", user: { role: "owner" } });
  expect(byGroups(db, "lena", "owner")).toMatchObject({ kind: "in", created: false });
  expect(roles(db)).toEqual({ elias: "owner", lena: "owner" });
});

test("groups: only the last sign-in tells whether a missing claim means none", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  createUser(db, { name: "elias", role: "owner", passwordHash: "x" })._unsafeUnwrap();
  const signIn = (role?: Role | null | "missing") =>
    signInIdentity(db, { issuer: "i", subject: "lena", name: "lena", role })._unsafeUnwrap().kind;
  expect([signIn("missing"), signIn("viewer"), signIn("missing"), signIn("missing")]).toEqual([
    "unsaid",
    "in",
    "refused",
    "refused",
  ]);
  // Groups were taken out of the config: from then on it is an owner who turns them on. Then put back.
  expect(signIn()).toBe("off");
  updateUser(db, getUserByName(db, "lena")._unsafeUnwrap()?.id ?? 0, { turn: { on: ["groups"] } })._unsafeUnwrap();
  expect([signIn(), signIn("missing")]).toEqual(["in", "unsaid"]);
});

test("groups: someone who lost them is signed out everywhere, and no longer counts as an owner", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const lena = byGroups(db, "lena", "owner").user;
  byGroups(db, "omar", "owner");
  const session = createSession(db, lena?.id ?? 0, Temporal.Duration.from({ days: 1 }))._unsafeUnwrap();
  grant(db, "tv", lena?.id ?? 0, { clientId: "skoop-tv" });
  expect(byGroups(db, "lena", null)).toMatchObject({ kind: "refused", user: { name: "lena" } });
  expect(getSession(db, session)._unsafeUnwrap()).toBeUndefined();
  expect(getTokenByRefresh(db, "r-tv")._unsafeUnwrap()).toBeUndefined();
  expect(offBy(db)).toEqual({ lena: ["groups"], omar: [] });
  // Omar is the only owner now, whatever lena was.
  expect(byGroups(db, "omar", "viewer")).toMatchObject({ kind: "in", kept: true, user: { role: "owner" } });
  expect(byGroups(db, "omar", null)).toMatchObject({ kind: "in", kept: true, user: { role: "owner", active: true } });
  // A group lets her in again, as what it says.
  expect(byGroups(db, "lena", "manager")).toMatchObject({
    kind: "in",
    on: true,
    was: "viewer",
    user: { active: true },
  });
  expect(roles(db)).toEqual({ lena: "manager", omar: "owner" });
});

test("groups: a linked account they shut out comes back no higher than it was", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  createUser(db, { name: "elias", role: "owner", passwordHash: "x" })._unsafeUnwrap();
  const lena = createUser(db, { name: "lena", role: "manager", passwordHash: "x" })._unsafeUnwrap();
  linkIdentity(db, lena.id, { issuer: "i", subject: "lena", role: "manager" })._unsafeUnwrap();
  expect(byGroups(db, "lena", null)).toMatchObject({ kind: "refused", user: { active: false } });
  expect(createPasswordSession(db, lena, Temporal.Duration.from({ days: 1 }))).toBeOk(undefined);
  expect(byGroups(db, "lena", "owner")).toMatchObject({ kind: "in", on: true, user: { role: "manager" } });
});

test("turned off: each takes back only its own, and groups never undo what an owner did", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  createUser(db, { name: "elias", role: "owner", passwordHash: "x" })._unsafeUnwrap();
  const id = byGroups(db, "lena", "viewer").user?.id ?? 0;
  updateUser(db, id, { turn: { off: "owner" } })._unsafeUnwrap();
  expect(byGroups(db, "lena", "manager")).toMatchObject({ kind: "off", user: { role: "manager", offBy: ["owner"] } });
  expect(byGroups(db, "lena", null).kind).toBe("refused");
  updateUser(db, id, { turn: { off: "groups" } })._unsafeUnwrap();
  expect(offBy(db).lena).toEqual(["owner", "groups"]);
  expect(updateUser(db, id, { turn: { on: ["owner"] } })._unsafeUnwrap().active).toBe(false);
  expect(byGroups(db, "lena", "viewer")).toMatchObject({ kind: "in", on: true, user: { active: true } });
});

test("turned off: they are signed out everywhere, and keep everything else", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  createUser(db, { name: "elias", role: "owner", passwordHash: "x" })._unsafeUnwrap();
  const lena = createUser(db, { name: "lena", role: "manager", passwordHash: "x" })._unsafeUnwrap();
  updateUser(db, lena.id, { prefs: { sdh: true } })._unsafeUnwrap();
  db.$client.run("INSERT INTO watch (user_id, imdb_id, key, position) VALUES (?, 'tt0000001', 'movie', 42)", [lena.id]);
  createSession(db, lena.id, Temporal.Duration.from({ days: 1 }))._unsafeUnwrap();
  grant(db, "tv", lena.id, { clientId: "skoop-tv" });
  const off = updateUser(db, lena.id, { turn: { off: "owner" } })._unsafeUnwrap();
  const { updatedAt: _, ...kept } = { ...lena, prefs: { sdh: true }, active: false, offBy: ["owner"] };
  expect(off).toMatchObject(kept);
  const rows = (table: string) => db.$client.query(`SELECT * FROM ${table} WHERE user_id = ?`).all(lena.id).length;
  expect(["watch", "sessions", "oauth_tokens"].map(rows)).toEqual([1, 0, 0]);
});

test("the last owner: not turned off by anyone, and one who is off is no other owner", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const lastOwner = expect.objectContaining({ code: "last_owner" });
  const [a, b] = ["a", "b"].map(
    (name) => createUser(db, { name, role: "owner", passwordHash: "x" })._unsafeUnwrap().id,
  );
  if (a === undefined || b === undefined) return expect.unreachable();
  expect(updateUser(db, a, { turn: { off: "owner" } })).toBeOk();
  for (const by of OFF_REASONS) expect(updateUser(db, b, { turn: { off: by } })).toBeErr(lastOwner);
  expect(updateUser(db, b, { role: "viewer" })).toBeErr(lastOwner);
  expect(deleteUser(db, b)).toBeErr(lastOwner);
  expect(offBy(db)).toEqual({ a: ["owner"], b: [] });
  // The one who is off may go.
  expect(updateUser(db, a, { role: "viewer" })).toBeOk();
  expect(deleteUser(db, a)).toBeOk(true);
});

test("signing out everywhere also ends what was just then being made from a sign-in", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const u = createUser(db, { name: "elias", role: "owner", passwordHash: "old" })._unsafeUnwrap();
  const day = Temporal.Duration.from({ days: 1 });
  const raw = createSession(db, u.id, day)._unsafeUnwrap();
  const session = getSession(db, raw)._unsafeUnwrap();
  if (!session) return expect.unreachable();
  grant(db, "web", u.id, { clientId: "skoop-web" });
  const t = Temporal.Now.instant().add({ hours: 1 });
  const next = {
    id: "next",
    refreshId: null,
    clientId: "skoop-web",
    userId: u.id,
    scope: "openid",
    codeId: "web",
    accessExpiresAt: t,
    refreshExpiresAt: null,
  };
  // A refresh has just retired the token before it.
  revokeToken(db, "web")._unsafeUnwrap();
  expect(inSession(db, session, () => ok("done"))).toBeOk("done");
  expect(insertToken(db, next)).toBeOk(true);

  revokeUserAuth(db, u.id)._unsafeUnwrap();
  updateUser(db, u.id, { passwordHash: "new" })._unsafeUnwrap();
  expect(insertToken(db, { ...next, id: "late" })).toBeOk(false);
  expect(inSession(db, session, () => ok("done"))).toBeOk(undefined);
  // The password was the right one when it was checked.
  expect(createPasswordSession(db, u, day)).toBeOk(undefined);
  expect(createPasswordSession(db, { ...u, passwordHash: "new" }, day)).toBeOk(expect.any(String));
});

test("the last owner: one who has no way to sign in does not count as another", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  // From a provider that has since been changed for another.
  signInIdentity(db, { issuer: "old", subject: "s", name: "lena", role: "owner" })._unsafeUnwrap();
  const current = signInIdentity(db, { issuer: "i", subject: "s", name: "lena", role: "owner" })._unsafeUnwrap().user;
  expect(signInIdentity(db, { issuer: "i", subject: "s", name: "lena", role: null })).toBeOk(
    expect.objectContaining({ kind: "in", kept: true }),
  );
  const lastOwner = expect.objectContaining({ code: "last_owner" });
  expect(updateUser(db, current?.id ?? 0, { role: "viewer" }, "i")).toBeErr(lastOwner);
  expect(deleteUser(db, current?.id ?? 0, "i")).toBeErr(lastOwner);
  // The one who cannot get in may go.
  const stale = getUserByName(db, "lena")._unsafeUnwrap();
  expect(deleteUser(db, stale?.id ?? 0, "i")).toBeOk(true);
  // Without a provider, only a password is a way in.
  createUser(db, { name: "elias", role: "owner", passwordHash: "x" })._unsafeUnwrap();
  expect(updateUser(db, current?.id ?? 0, { role: "viewer" })).toBeOk();
});

test("the last owner: not demoted or deleted by anyone; anything else about them may change", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const a = createUser(db, { name: "a", role: "owner", passwordHash: "x" })._unsafeUnwrap();
  const b = createUser(db, { name: "b", role: "owner", passwordHash: "x" })._unsafeUnwrap();
  const lastOwner = expect.objectContaining({ code: "last_owner" });
  expect(updateUser(db, a.id, { role: "viewer" })).toBeOk();
  expect(updateUser(db, b.id, { role: "viewer" })).toBeErr(lastOwner);
  expect(deleteUser(db, b.id)).toBeErr(lastOwner);
  expect(updateUser(db, b.id, { name: "bee", role: "owner" })).toBeOk();
  expect(roles(db)).toEqual({ a: "viewer", bee: "owner" });
  expect(deleteUser(db, a.id)).toBeOk(true);
  expect(deleteUser(db, a.id)).toBeOk(false);
});

test("a new password for an owner signs them out everywhere, and is for owners only", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const ines = byGroups(db, "ines", "owner").user;
  const lena = createUser(db, { name: "lena", role: "manager", passwordHash: "old" })._unsafeUnwrap();
  const day = Temporal.Duration.from({ days: 1 });
  createUser(db, { name: "elias", role: "owner", passwordHash: "x" })._unsafeUnwrap();
  for (const by of OFF_REASONS) updateUser(db, ines?.id ?? 0, { turn: { off: by } })._unsafeUnwrap();
  const [hers, theirs] = [ines?.id ?? 0, lena.id].map((id) => createSession(db, id, day)._unsafeUnwrap());
  grant(db, "tv", ines?.id ?? 0, { clientId: "skoop-tv" });

  expect(resetOwnerPassword(db, "ines", "new")).toBeOk(
    expect.objectContaining({ role: "owner", passwordHash: "new", active: true }),
  );
  expect(getSession(db, hers ?? "")._unsafeUnwrap()).toBeUndefined();
  expect(getTokenByRefresh(db, "r-tv")._unsafeUnwrap()).toBeUndefined();
  // Still the person the provider knows.
  expect(byGroups(db, "ines", "owner").user?.id).toBe(ines?.id);

  for (const name of ["lena", "INES", "nobody"]) expect(resetOwnerPassword(db, name, "new")).toBeOk(undefined);
  expect(getUser(db, lena.id)._unsafeUnwrap()?.passwordHash).toBe("old");
  expect(getSession(db, theirs ?? "")._unsafeUnwrap()?.user.name).toBe("lena");
});

test("identities: the name there is kept for someone new, refreshed at each sign-in, cut and safe to print", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const named = (name?: string) => {
    const id = signInIdentity(db, { issuer: "i", subject: "s", name })._unsafeUnwrap().user?.id ?? 0;
    return identityOf(db, id, "i")._unsafeUnwrap()?.name;
  };
  expect(named("Lena Berg")).toBe("Lena Berg");
  expect(named("lena@example.com")).toBe("lena@example.com");
  expect(named("é".repeat(70))).toBe("é".repeat(64));
  // Whole characters: half of one is none.
  expect(named("😀".repeat(70))).toBe("😀".repeat(64));
  expect(named("a\u001b[31mb\r\n\u0000c\u009b\u007fd\u202ee\u2066f\u200fg")).toBe("a[31mbcdefg");
  expect(named(" \u202e ")).toBeNull();
  expect(named()).toBeNull();
  const linked = createUser(db, { name: "elias", role: "owner" })._unsafeUnwrap().id;
  linkIdentity(db, linked, { issuer: "i", subject: "e", name: "e\u001bl" })._unsafeUnwrap();
  expect(identityOf(db, linked, "i")._unsafeUnwrap()?.name).toBe("el");
});

test("identities: removing the person removes theirs", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  const { user } = signInIdentity(db, { issuer: "i", subject: "s", name: "lena" })._unsafeUnwrap();
  deleteUser(db, user?.id ?? 0)._unsafeUnwrap();
  expect(db.$client.query("SELECT * FROM identities").all()).toEqual([]);
});

test("userNameFrom: what a provider calls someone, as a name Skoop takes", () => {
  for (const [given, name] of [
    ["lena", "lena"],
    ["lena@example.com", "lena"],
    ["José Ñandú", "Jose-Nandu"],
    ["  a / b  ", "a-b"],
    ["@home", "user"],
    ["李", "user"],
    ["", "user"],
    ["x".repeat(300), "x".repeat(64)],
  ] as const)
    expect([given, userNameFrom(given)]).toEqual([given, name]);
});
