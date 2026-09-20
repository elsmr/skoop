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
  getDeviceCodeByUserCode,
  decideDeviceCode,
  pollDeviceCode,
  deleteDeviceCode,
} from "@skoop/core";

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
  expect(hasScope(scopesOf("viewer").join(" "), "jobs:write")).toBe(false);
  expect(hasScope(scopesOf("manager").join(" "), "jobs:write")).toBe(true);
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
  })._unsafeUnwrap();
  expect(getDeviceCodeByUserCode(db, "ABCD2345")._unsafeUnwrap()?.clientId).toBe("skoop-tv");
  const first = pollDeviceCode(db, "dev1")._unsafeUnwrap();
  expect(first?.state).toBe("pending");
  expect(first?.lastPollAt).toBeNull();
  expect(first?.user).toBeNull();
  expect(pollDeviceCode(db, "dev1")._unsafeUnwrap()?.lastPollAt).not.toBeNull();
  expect(decideDeviceCode(db, "ABCD2345", u.id, true)._unsafeUnwrap()).toBe(true);
  expect(decideDeviceCode(db, "ABCD2345", u.id, true)._unsafeUnwrap()).toBe(false);
  expect(getDeviceCodeByUserCode(db, "ABCD2345")._unsafeUnwrap()).toBeUndefined();
  const approved = pollDeviceCode(db, "dev1")._unsafeUnwrap();
  expect(approved?.state).toBe("approved");
  expect(approved?.user?.name).toBe("elias");
  deleteDeviceCode(db, "dev1")._unsafeUnwrap();
  expect(pollDeviceCode(db, "dev1")._unsafeUnwrap()).toBeUndefined();

  const past = Temporal.Now.instant().subtract({ minutes: 1 });
  insertDeviceCode(db, {
    deviceCode: "old",
    userCode: "OLD00000",
    clientId: "skoop-tv",
    scope: "",
    expiresAt: past,
  })._unsafeUnwrap();
  expect(getDeviceCodeByUserCode(db, "OLD00000")._unsafeUnwrap()).toBeUndefined();
  expect(decideDeviceCode(db, "OLD00000", u.id, false)._unsafeUnwrap()).toBe(false);
  insertDeviceCode(db, {
    deviceCode: "new",
    userCode: "NEW00000",
    clientId: "skoop-tv",
    scope: "",
    expiresAt: soon,
  })._unsafeUnwrap();
  expect(pollDeviceCode(db, "old")._unsafeUnwrap()).toBeUndefined();
});
