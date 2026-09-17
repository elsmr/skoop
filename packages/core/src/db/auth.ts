import { and, count, eq, gt, isNull, lt, or } from "drizzle-orm";
import { type Role, secret } from "../auth";
import { attempt, err, fail, ok, type R } from "../result";
import type { Db } from "./index";
import {
  type OAuthCode,
  type OAuthToken,
  oauthCodes,
  oauthTokens,
  type Session,
  sessions,
  type User,
  users,
} from "./schema";

const SCOPE = "db.auth";
const now = () => Temporal.Now.instant();
const later = (i: Temporal.Instant, d: Temporal.Duration) => i.toZonedDateTimeISO("UTC").add(d).toInstant();
// Only hashes of bearer secrets touch the disk.
export const digest = (raw: string) => new Bun.CryptoHasher("sha256").update(raw).digest("base64url");

// ---- users -----------------------------------------------------------------

export const countUsers = (db: Db): R<number> =>
  attempt(SCOPE, () => db.select({ n: count() }).from(users).get()?.n ?? 0);

export const getUser = (db: Db, id: number): R<User | undefined> =>
  attempt(SCOPE, () => db.select().from(users).where(eq(users.id, id)).get());

export const getUserByName = (db: Db, name: string): R<User | undefined> =>
  attempt(SCOPE, () => db.select().from(users).where(eq(users.name, name)).get());

export const listUsers = (db: Db): R<User[]> => attempt(SCOPE, () => db.select().from(users).all());

export const createUser = (db: Db, u: { name: string; role: Role; passwordHash?: string | null }): R<User> =>
  attempt(SCOPE, () => db.insert(users).values(u).returning().get());

export const updateUser = (db: Db, id: number, p: Partial<Pick<User, "name" | "role" | "passwordHash">>): R<User> =>
  attempt(SCOPE, () =>
    db
      .update(users)
      .set({ ...p, updatedAt: now() })
      .where(eq(users.id, id))
      .returning()
      .get(),
  ).andThen((row) => (row ? ok(row) : err(fail(SCOPE, `no user ${id}`))));

export const deleteUser = (db: Db, id: number): R<boolean> =>
  attempt(SCOPE, () => db.delete(users).where(eq(users.id, id)).returning({ id: users.id }).all().length > 0);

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

export const insertCode = (db: Db, c: Omit<OAuthCode, "revokedAt">): R<void> =>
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

export const revokeCode = (db: Db, code: string): R<void> =>
  attempt(SCOPE, () => {
    db.update(oauthCodes)
      .set({ revokedAt: now() })
      .where(eq(oauthCodes.code, digest(code)))
      .run();
  });

// ---- access / refresh tokens -----------------------------------------------

export const insertToken = (db: Db, t: Omit<OAuthToken, "revokedAt" | "createdAt">): R<void> =>
  attempt(SCOPE, () => {
    db.insert(oauthTokens).values(t).run();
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

export const revokeUserTokens = (db: Db, userId: number): R<void> =>
  attempt(SCOPE, () => {
    db.update(oauthTokens)
      .set({ revokedAt: now() })
      .where(and(eq(oauthTokens.userId, userId), isNull(oauthTokens.revokedAt)))
      .run();
    db.delete(sessions).where(eq(sessions.userId, userId)).run();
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
