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
