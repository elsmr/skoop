import { expect, test } from "bun:test";
import {
  openDb,
  createUser,
  countUsers,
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
} from "../index";

test("auth tables and queries round-trip", () => {
  const db = openDb(":memory:")._unsafeUnwrap();
  expect(countUsers(db)._unsafeUnwrap()).toBe(0);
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
