import { and, asc, count, desc, eq, gt, inArray, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import type { Role, Device } from "@skoop/contract";
import { CLIENTS, secret } from "../auth";
import type { Db } from "./index";
import {
  type OAuthClientRow,
  type OAuthCode,
  type OAuthDeviceCode,
  oauthClients,
  type OAuthToken,
  oauthCodes,
  oauthDeviceCodes,
  oauthTokens,
  type Session,
  sessions,
  type User,
  users,
} from "./schema";
import { attempt, err, fail, ok, type R } from "@skoop/std/result";

const SCOPE = "db.auth";
const now = () => Temporal.Now.instant();
const later = (i: Temporal.Instant, d: Temporal.Duration) => i.toZonedDateTimeISO("UTC").add(d).toInstant();
// Only hashes of bearer secrets touch the disk.
export const digest = (raw: string) => new Bun.CryptoHasher("sha256").update(raw).digest("base64url");

// ---- users -----------------------------------------------------------------

export const hasOwner = (db: Db): R<boolean> =>
  attempt(SCOPE, () => db.select({ id: users.id }).from(users).where(eq(users.role, "owner")).get() !== undefined);

export const getUser = (db: Db, id: number): R<User | undefined> =>
  attempt(SCOPE, () => db.select().from(users).where(eq(users.id, id)).get());

export const getUserByName = (db: Db, name: string): R<User | undefined> =>
  attempt(SCOPE, () => db.select().from(users).where(eq(users.name, name)).get());

export const listUsers = (db: Db): R<User[]> =>
  attempt(SCOPE, () => db.select().from(users).orderBy(asc(users.createdAt), asc(users.name)).all());

export const createUser = (db: Db, u: { name: string; role: Role; passwordHash?: string | null }): R<User> =>
  attempt(SCOPE, () => db.insert(users).values(u).returning().get());

// The first owner, or why not. The daemon and `skoop claim` are two processes on
// one database: `immediate` takes the write lock before looking for an owner.
export const claimOwner = (db: Db, u: { name: string; passwordHash: string }): R<User | "claimed" | "name-taken"> =>
  attempt(SCOPE, () =>
    db.$client
      .transaction(() =>
        hasOwner(db).andThen((owned): R<User | "claimed" | "name-taken"> =>
          owned
            ? ok("claimed")
            : getUserByName(db, u.name).andThen((taken): R<User | "name-taken"> =>
                taken ? ok("name-taken") : createUser(db, { ...u, role: "owner" }),
              ),
        ),
      )
      .immediate(),
  ).andThen((r) => r);

export const updateUser = (
  db: Db,
  id: number,
  p: Partial<Pick<User, "name" | "role" | "passwordHash" | "prefs">>,
): R<User> =>
  attempt(SCOPE, () =>
    db
      .update(users)
      .set({ ...p, updatedAt: now() })
      .where(eq(users.id, id))
      .returning()
      .get(),
  ).andThen((row) => (row ? ok(row) : err(fail(SCOPE, `no user ${id}`))));

// Sessions, codes and tokens go with it (ON DELETE cascade).
export const deleteUser = (db: Db, id: number): R<boolean> =>
  attempt(SCOPE, () => db.delete(users).where(eq(users.id, id)).returning().all().length > 0);

// ---- login sessions (the authorization server's own cookie) ----------------

// Returns the raw id for the cookie; only its hash is stored.
export const createSession = (db: Db, userId: number, ttl: Temporal.Duration): R<string> => {
  const raw = secret();
  return attempt(SCOPE, () => {
    db.insert(sessions)
      .values({ idHash: digest(raw), userId, expiresAt: later(now(), ttl) })
      .run();
    return raw;
  });
};

export const getSession = (db: Db, raw: string): R<(Session & { user: User }) | undefined> =>
  attempt(SCOPE, () => {
    const row = db
      .select()
      .from(sessions)
      .innerJoin(users, eq(sessions.userId, users.id))
      .where(and(eq(sessions.idHash, digest(raw)), gt(sessions.expiresAt, now())))
      .get();
    return row ? { ...row.sessions, user: row.users } : undefined;
  });

export const deleteSession = (db: Db, raw: string): R<void> =>
  attempt(SCOPE, () => {
    db.delete(sessions)
      .where(eq(sessions.idHash, digest(raw)))
      .run();
  });

// ---- authorization codes ---------------------------------------------------

export const insertCode = (db: Db, c: Omit<OAuthCode, "revokedAt" | "resource">): R<void> =>
  attempt(SCOPE, () => {
    db.insert(oauthCodes)
      .values({ ...c, code: digest(c.code) })
      .run();
  });

export const getCode = (db: Db, code: string): R<(OAuthCode & { user: User }) | undefined> =>
  attempt(SCOPE, () => {
    const row = db
      .select()
      .from(oauthCodes)
      .innerJoin(users, eq(oauthCodes.userId, users.id))
      .where(eq(oauthCodes.code, digest(code)))
      .get();
    return row ? { ...row.oauth_codes, user: row.users } : undefined;
  });

// The authorization request's resources (RFC 8707), set once the code exists:
// the library issues codes without them.
export const setCodeResource = (db: Db, code: string, resource: string): R<void> =>
  attempt(SCOPE, () => {
    db.update(oauthCodes)
      .set({ resource })
      .where(eq(oauthCodes.code, digest(code)))
      .run();
  });

// Whether any code or token was ever issued to this client and is still on record.
export const hasGrant = (db: Db, clientId: string): R<boolean> =>
  attempt(
    SCOPE,
    () =>
      db.select({ id: oauthTokens.id }).from(oauthTokens).where(eq(oauthTokens.clientId, clientId)).get() !==
        undefined ||
      db.select({ code: oauthCodes.code }).from(oauthCodes).where(eq(oauthCodes.clientId, clientId)).get() !==
        undefined,
  );

export const revokeCode = (db: Db, code: string): R<void> =>
  attempt(SCOPE, () => {
    db.update(oauthCodes)
      .set({ revokedAt: now() })
      .where(eq(oauthCodes.code, digest(code)))
      .run();
  });

// ---- device codes (RFC 8628) -----------------------------------------------

// Expired rows go with each new one; nothing else needs a timer.
export const pendingDeviceCodes = (db: Db): R<OAuthDeviceCode[]> =>
  attempt(SCOPE, () =>
    db
      .select()
      .from(oauthDeviceCodes)
      .where(and(eq(oauthDeviceCodes.state, "pending"), gt(oauthDeviceCodes.expiresAt, now())))
      .all(),
  );

export const insertDeviceCode = (
  db: Db,
  c: Pick<OAuthDeviceCode, "deviceCode" | "userCode" | "clientId" | "scope" | "expiresAt" | "device">,
): R<void> =>
  attempt(SCOPE, () => {
    db.delete(oauthDeviceCodes).where(lt(oauthDeviceCodes.expiresAt, now())).run();
    db.insert(oauthDeviceCodes)
      .values({ ...c, deviceCode: digest(c.deviceCode) })
      .run();
  });

// The row a person is about to approve: pending and still valid.
export const getDeviceCodeByUserCode = (db: Db, userCode: string): R<OAuthDeviceCode | undefined> =>
  attempt(SCOPE, () =>
    db
      .select()
      .from(oauthDeviceCodes)
      .where(
        and(
          eq(oauthDeviceCodes.userCode, userCode),
          eq(oauthDeviceCodes.state, "pending"),
          gt(oauthDeviceCodes.expiresAt, now()),
        ),
      )
      .get(),
  );

// False when there was no pending, valid row to decide. The poll clock is
// reset so the device's next poll is answered, not told to slow down. The
// approver may rename the device; a name for a device that sent none is dropped.
export const decideDeviceCode = (
  db: Db,
  userCode: string,
  userId: number,
  approve: boolean,
  name?: string,
): R<boolean> =>
  attempt(SCOPE, () => {
    const device = db
      .select({ device: oauthDeviceCodes.device })
      .from(oauthDeviceCodes)
      .where(eq(oauthDeviceCodes.userCode, userCode))
      .get()?.device;
    return (
      db
        .update(oauthDeviceCodes)
        .set({
          state: approve ? "approved" : "denied",
          userId,
          lastPollAt: null,
          ...(device && name ? { device: { ...device, name } } : {}),
        })
        .where(
          and(
            eq(oauthDeviceCodes.userCode, userCode),
            eq(oauthDeviceCodes.state, "pending"),
            gt(oauthDeviceCodes.expiresAt, now()),
          ),
        )
        .returning()
        .all().length > 0
    );
  });

// The device asking for its token. `lastPollAt` in the row is the previous
// poll, for the caller's slow_down; this one is stamped on the way out.
export const pollDeviceCode = (db: Db, deviceCode: string): R<(OAuthDeviceCode & { user: User | null }) | undefined> =>
  attempt(SCOPE, () => {
    const hash = digest(deviceCode);
    const row = db
      .select()
      .from(oauthDeviceCodes)
      .leftJoin(users, eq(oauthDeviceCodes.userId, users.id))
      .where(eq(oauthDeviceCodes.deviceCode, hash))
      .get();
    if (!row) return undefined;
    db.update(oauthDeviceCodes).set({ lastPollAt: now() }).where(eq(oauthDeviceCodes.deviceCode, hash)).run();
    return { ...row.oauth_device_codes, user: row.users };
  });

export const deleteDeviceCode = (db: Db, deviceCode: string): R<void> =>
  attempt(SCOPE, () => {
    db.delete(oauthDeviceCodes)
      .where(eq(oauthDeviceCodes.deviceCode, digest(deviceCode)))
      .run();
  });

// ---- access / refresh tokens -----------------------------------------------

// A token refreshed within a family inherits the family's device; the grant
// that opened the family stamps it afterwards (setTokenDevice). Its resources
// and grant time come from the family too, and the first token's resources
// from the authorization code (`codeId` is the raw code).
export const insertToken = (
  db: Db,
  t: Omit<OAuthToken, "revokedAt" | "createdAt" | "device" | "resource" | "grantedAt">,
): R<void> =>
  attempt(SCOPE, () => {
    const family = t.codeId
      ? db
          .select({ device: oauthTokens.device, resource: oauthTokens.resource, grantedAt: oauthTokens.grantedAt })
          .from(oauthTokens)
          .where(eq(oauthTokens.codeId, t.codeId))
          .get()
      : undefined;
    const code =
      t.codeId && !family
        ? db
            .select({ resource: oauthCodes.resource })
            .from(oauthCodes)
            .where(eq(oauthCodes.code, digest(t.codeId)))
            .get()
        : undefined;
    db.insert(oauthTokens)
      .values({
        ...t,
        device: family?.device ?? null,
        resource: family?.resource ?? code?.resource ?? null,
        grantedAt: family ? family.grantedAt : now(),
      })
      .run();
  });

export const setTokenDevice = (db: Db, id: string, device: Device | null): R<void> =>
  attempt(SCOPE, () => {
    db.update(oauthTokens).set({ device }).where(eq(oauthTokens.id, id)).run();
  });

// One row per live family of a client for this user: the token in force,
// whose `createdAt` is the last refresh, and the device behind it.
export type DeviceSession = { family: string; device: Device | null; lastActive: Temporal.Instant };
export const listDeviceSessions = (db: Db, userId: number, clientId: string): R<DeviceSession[]> =>
  attempt(SCOPE, () => {
    const rows = db
      .select()
      .from(oauthTokens)
      .where(
        and(
          eq(oauthTokens.userId, userId),
          eq(oauthTokens.clientId, clientId),
          isNull(oauthTokens.revokedAt),
          gt(oauthTokens.refreshExpiresAt, now()),
        ),
      )
      .orderBy(desc(oauthTokens.createdAt))
      .all();
    const seen = new Set<string>();
    return rows.flatMap((r) => {
      if (!r.codeId || seen.has(r.codeId)) return [];
      seen.add(r.codeId);
      return [{ family: r.codeId, device: r.device, lastActive: r.createdAt }];
    });
  });

// Revokes a family, but only the caller's own. False when it was not theirs or already gone.
export const revokeOwnFamily = (db: Db, userId: number, codeId: string): R<boolean> =>
  attempt(
    SCOPE,
    () =>
      db
        .update(oauthTokens)
        .set({ revokedAt: now() })
        .where(and(eq(oauthTokens.codeId, codeId), eq(oauthTokens.userId, userId), isNull(oauthTokens.revokedAt)))
        .returning()
        .all().length > 0,
  );

// A TV signed in again (after a reinstall, say) replaces its own earlier sessions. The device id
// is the TV's claim, so this only ever reaches the approving user's sessions: a forged id can sign
// out no one but a device of the person who just typed the code.
export const revokeDeviceFamilies = (
  db: Db,
  userId: number,
  clientId: string,
  deviceId: string,
  keepCodeId: string,
): R<void> =>
  attempt(SCOPE, () => {
    db.update(oauthTokens)
      .set({ revokedAt: now() })
      .where(
        and(
          eq(oauthTokens.userId, userId),
          eq(oauthTokens.clientId, clientId),
          eq(sql`json_extract(${oauthTokens.device}, '$.id')`, deviceId),
          ne(oauthTokens.codeId, keepCodeId),
          isNull(oauthTokens.revokedAt),
        ),
      )
      .run();
  });

// ---- registered clients (RFC 7591) ------------------------------------------

// Anyone may register, so each registration first drops the clients nobody
// got a code for within a day, then is refused (false) at `max` rows: a flood
// of registrations fills a bounded table, not the disk.
export const registerClient = (
  db: Db,
  c: Pick<OAuthClientRow, "id" | "name" | "redirectUris" | "clientUri" | "logoUri">,
  max: number,
): R<boolean> =>
  attempt(SCOPE, () =>
    db.$client.transaction(() => {
      const stale = later(now(), Temporal.Duration.from({ hours: -24 }));
      db.delete(oauthClients)
        .where(and(isNull(oauthClients.usedAt), lt(oauthClients.createdAt, stale)))
        .run();
      if ((db.select({ n: count() }).from(oauthClients).get()?.n ?? 0) >= max) return false;
      db.insert(oauthClients).values(c).run();
      return true;
    })(),
  );

export const getRegisteredClient = (db: Db, id: string): R<OAuthClientRow | undefined> =>
  attempt(SCOPE, () => db.select().from(oauthClients).where(eq(oauthClients.id, id)).get());

// A code was issued to it: it is in use, and no longer pruned.
export const markClientUsed = (db: Db, id: string): R<void> =>
  attempt(SCOPE, () => {
    db.update(oauthClients).set({ usedAt: now() }).where(eq(oauthClients.id, id)).run();
  });

// ---- third-party grants -----------------------------------------------------

const FIRST_PARTY: readonly string[] = Object.values(CLIENTS).map((c) => c.id);

// A client that is not one of Skoop's own, as this user granted it: every
// family still redeemable, its access or its refresh token unexpired. The
// rows not revoked are the tokens in force, refresh revoking the one before.
export type AppGrant = {
  clientId: string;
  // RFC 8707 resource URIs and scopes, of every family together.
  resource: string[];
  scope: string[];
  grantedAt: Temporal.Instant;
  lastUsed: Temporal.Instant;
  // A registered client's (RFC 7591), with the name it gave itself, if any.
  registered?: { name: string | null };
};
export const listAppGrants = (db: Db, userId: number): R<AppGrant[]> =>
  attempt(SCOPE, () => {
    const t = now();
    const rows = db
      .select()
      .from(oauthTokens)
      .where(
        and(
          eq(oauthTokens.userId, userId),
          notInArray(oauthTokens.clientId, [...FIRST_PARTY]),
          isNull(oauthTokens.revokedAt),
          or(gt(oauthTokens.accessExpiresAt, t), gt(oauthTokens.refreshExpiresAt, t)),
        ),
      )
      .orderBy(desc(oauthTokens.createdAt))
      .all();
    const words = (s: string | null) => (s ?? "").split(" ").filter(Boolean);
    const grants = new Map<string, AppGrant>();
    for (const r of rows) {
      const granted = r.grantedAt ?? r.createdAt;
      const g = grants.get(r.clientId);
      grants.set(
        r.clientId,
        g
          ? {
              ...g,
              resource: [...new Set([...g.resource, ...words(r.resource)])],
              scope: [...new Set([...g.scope, ...words(r.scope)])],
              grantedAt: Temporal.Instant.compare(granted, g.grantedAt) < 0 ? granted : g.grantedAt,
            }
          : {
              clientId: r.clientId,
              resource: words(r.resource),
              scope: words(r.scope),
              grantedAt: granted,
              lastUsed: r.createdAt,
            },
      );
    }
    const ids = [...grants.keys()];
    const registered = new Map(
      ids.length === 0
        ? []
        : db
            .select({ id: oauthClients.id, name: oauthClients.name })
            .from(oauthClients)
            .where(inArray(oauthClients.id, ids))
            .all()
            .map((c) => [c.id, { name: c.name }]),
    );
    return [...grants.values()].map((g) => {
      const r = registered.get(g.clientId);
      return r ? { ...g, registered: r } : g;
    });
  });

// Ends every grant this user made to a third-party client: its token families,
// and any code not yet redeemed, which would open a new one. An access token
// already out stays good until it expires. False when there was nothing live.
export const revokeAppGrants = (db: Db, userId: number, clientId: string): R<boolean> =>
  attempt(SCOPE, () => {
    if (FIRST_PARTY.includes(clientId)) return false;
    const t = now();
    db.update(oauthCodes)
      .set({ revokedAt: t })
      .where(and(eq(oauthCodes.userId, userId), eq(oauthCodes.clientId, clientId), isNull(oauthCodes.revokedAt)))
      .run();
    return (
      db
        .update(oauthTokens)
        .set({ revokedAt: t })
        .where(and(eq(oauthTokens.userId, userId), eq(oauthTokens.clientId, clientId), isNull(oauthTokens.revokedAt)))
        .returning()
        .all().length > 0
    );
  });

// A new password signs the user out everywhere: login sessions, every token
// family of every client, codes not yet redeemed and TV sign-ins approved but
// not yet collected. Access tokens already out stay good until they expire.
export const revokeUserAuth = (db: Db, userId: number): R<void> =>
  attempt(SCOPE, () => {
    const t = now();
    db.$client.transaction(() => {
      db.delete(sessions).where(eq(sessions.userId, userId)).run();
      db.delete(oauthDeviceCodes).where(eq(oauthDeviceCodes.userId, userId)).run();
      db.update(oauthCodes)
        .set({ revokedAt: t })
        .where(and(eq(oauthCodes.userId, userId), isNull(oauthCodes.revokedAt)))
        .run();
      db.update(oauthTokens)
        .set({ revokedAt: t })
        .where(and(eq(oauthTokens.userId, userId), isNull(oauthTokens.revokedAt)))
        .run();
    })();
  });

export const setRefresh = (db: Db, id: string, refreshId: string, refreshExpiresAt: Temporal.Instant): R<void> =>
  attempt(SCOPE, () => {
    db.update(oauthTokens)
      .set({ refreshId: digest(refreshId), refreshExpiresAt })
      .where(eq(oauthTokens.id, id))
      .run();
  });

export const getTokenByRefresh = (db: Db, refreshId: string): R<(OAuthToken & { user: User | null }) | undefined> =>
  attempt(SCOPE, () => {
    const row = db
      .select()
      .from(oauthTokens)
      .leftJoin(users, eq(oauthTokens.userId, users.id))
      .where(eq(oauthTokens.refreshId, digest(refreshId)))
      .get();
    return row ? { ...row.oauth_tokens, user: row.users } : undefined;
  });

// Whether the sign-in an access token came from still stands. A refresh revokes
// the token before it, which a page may just then be sending, so a revoked one
// counts for as long as its family has a live token.
export const isSignInLive = (db: Db, id: string): R<boolean> =>
  attempt(SCOPE, () => {
    const token = db.select().from(oauthTokens).where(eq(oauthTokens.id, id)).get();
    if (!token?.codeId) return token?.revokedAt === null;
    const live = and(eq(oauthTokens.codeId, token.codeId), isNull(oauthTokens.revokedAt));
    return db.select({ id: oauthTokens.id }).from(oauthTokens).where(live).get() !== undefined;
  });

export const revokeToken = (db: Db, id: string): R<void> =>
  attempt(SCOPE, () => {
    db.update(oauthTokens).set({ revokedAt: now() }).where(eq(oauthTokens.id, id)).run();
  });

// A replayed refresh token means the family leaked; every token from the same
// authorization goes with it.
export const revokeFamily = (db: Db, codeId: string): R<void> =>
  attempt(SCOPE, () => {
    db.update(oauthTokens)
      .set({ revokedAt: now() })
      .where(and(eq(oauthTokens.codeId, codeId), isNull(oauthTokens.revokedAt)))
      .run();
  });

// Rows nothing can redeem any more: expired, or revoked long enough ago that
// a replay would no longer verify either.
export const pruneAuth = (db: Db): R<void> =>
  attempt(SCOPE, () => {
    const t = now();
    const grace = later(t, Temporal.Duration.from({ hours: -24 }));
    db.delete(sessions).where(lt(sessions.expiresAt, t)).run();
    db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, t)).run();
    db.delete(oauthTokens)
      .where(
        or(
          and(
            lt(oauthTokens.accessExpiresAt, t),
            or(isNull(oauthTokens.refreshExpiresAt), lt(oauthTokens.refreshExpiresAt, t)),
          ),
          lt(oauthTokens.revokedAt, grace),
        ),
      )
      .run();
  });
