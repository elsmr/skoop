import { expect, test } from "bun:test";
import {
  openDb,
  createUser,
  hasOwner,
  createSession,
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
  revokeUserAuth,
  revokeToken,
  deleteUser,
  getUser,
  listUsers,
  getCode as codeOf,
  setCodeResource,
  registerClient,
  getRegisteredClient,
  markClientUsed,
  type Db,
} from "../index";

test("auth tables and queries round-trip", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  expect(hasOwner(db)._unsafeUnwrap()).toBe(false);
  const u = createUser(db, { name: "elias", role: "owner" })._unsafeUnwrap();
  const raw = createSession(db, u.id, Temporal.Duration.from({ days: 1 }))._unsafeUnwrap();
  expect(getSession(db, raw)._unsafeUnwrap()?.user.name).toBe("elias");
  expect(getSession(db, "nope")._unsafeUnwrap()).toBeUndefined();
  const t = Temporal.Now.instant().add({ minutes: 15 });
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
  insertCode(db, {
    code: "c1",
    clientId: "skoop-web",
    userId: u.id,
    scope: "library:read",
    redirectUri: null,
    codeChallenge: null,
    codeChallengeMethod: null,
    nonce: null,
    authTime: null,
    maxAge: null,
    expiresAt: t,
  })._unsafeUnwrap();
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
  insertCode(db, {
    code: id,
    clientId,
    userId,
    scope: o.scope ?? "library:read",
    redirectUri: null,
    codeChallenge: null,
    codeChallengeMethod: null,
    nonce: null,
    authTime: null,
    maxAge: null,
    expiresAt: t,
  })._unsafeUnwrap();
  if (o.resource) setCodeResource(db, id, o.resource)._unsafeUnwrap();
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
    expect(getTokenByRefresh(db, `r-${id}`)._unsafeUnwrap()?.revokedAt).not.toBeNull();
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
