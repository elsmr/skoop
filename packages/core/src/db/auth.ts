import { and, asc, count, desc, eq, gt, inArray, isNull, lt, ne, notInArray, or, sql } from "drizzle-orm";
import { invalid, type Role, type Device, USER_NAME_MAX } from "@skoop/contract";
import { CLIENTS, secret, userNameFrom } from "../auth";
import type { Db } from "./index";
import {
  identities,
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

// The install must keep someone who can manage it, so another owner counts only
// with a way in: a password, or an identity at `issuer`, the provider in use.
// Only true inside the transaction that makes the change, as that owner may be
// going at the same time.
const isLastOwner = (db: Db, id: number, issuer?: string): boolean => {
  const owners = db.select().from(users).where(eq(users.role, "owner")).all();
  const hasWayIn = (u: User) =>
    u.passwordHash !== null || (issuer !== undefined && hasIdentity(db, u.id, issuer).unwrapOr(false));
  return owners.some((u) => u.id === id) && !owners.some((u) => u.id !== id && hasWayIn(u));
};
const lastOwner = () => err(invalid("the last owner cannot be removed or demoted", "last_owner"));

export const updateUser = (
  db: Db,
  id: number,
  p: Partial<Pick<User, "name" | "role" | "passwordHash" | "prefs">>,
  issuer?: string,
): R<User> =>
  attempt(SCOPE, () =>
    db.$client
      .transaction((): R<User> => {
        if (p.role !== undefined && p.role !== "owner" && isLastOwner(db, id, issuer)) return lastOwner();
        const row = db
          .update(users)
          .set({ ...p, updatedAt: now() })
          .where(eq(users.id, id))
          .returning()
          .get();
        return row ? ok(row) : err(fail(SCOPE, `no user ${id}`));
      })
      .immediate(),
  ).andThen((r) => r);

// Sessions, codes and tokens go with it (ON DELETE cascade).
export const deleteUser = (db: Db, id: number, issuer?: string): R<boolean> =>
  attempt(SCOPE, () =>
    db.$client
      .transaction((): R<boolean> =>
        isLastOwner(db, id, issuer)
          ? lastOwner()
          : ok(db.delete(users).where(eq(users.id, id)).returning().all().length > 0),
      )
      .immediate(),
  ).andThen((r) => r);

// ---- identities at an OpenID provider ----------------------------------------

// What someone's groups at the provider say: a role, none (null), or nothing at
// all as the claim is missing. Undefined where groups decide nothing.
export type GroupRole = Role | null | "missing" | undefined;

// `was`: the role before the groups gave another. `kept`: the groups say less
// than owner, or nothing, but there is no other owner. `unsaid`: the claim is
// missing for someone no group has let in before; nothing has changed.
export type SignedIn =
  | { kind: "in"; user: User; created: boolean; was?: Role; kept?: true }
  | { kind: "refused"; user?: User }
  | { kind: "unsaid"; user?: undefined };

// As the provider writes it, so it goes to screens and terminals without what could
// steer them: control characters, and those that turn the direction of text around.
const STEERING = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g;
const calledThere = (name = ""): string | null =>
  [...name.slice(0, 1000).replace(STEERING, "").trim()].slice(0, USER_NAME_MAX).join("") || null;
const RANK: Record<Role, number> = { viewer: 0, manager: 1, owner: 2 };
export const outranks = (a: Role, b: Role): boolean => RANK[a] > RANK[b];
// The user this identity belongs to, made the first time it is seen. An
// existing user is never matched by name: whoever picks their name at the
// provider would get in as them. A taken name gets a number instead.
// `role` is what the person's groups say; left out, someone new is a viewer and
// the role is the owner's to set. With null they get in nowhere, and what they
// had ends: also their role, or they would go on counting as an owner.
// A linked account's role is never raised, only lowered: it may have been linked by
// someone else than its user (linkIdentity), who would rise with every group its
// owner at the provider gets.
export const signInIdentity = (
  db: Db,
  { issuer, subject, name, role: said }: { issuer: string; subject: string; name?: string; role?: GroupRole },
): R<SignedIn> =>
  attempt(SCOPE, () =>
    db.$client
      .transaction((): R<SignedIn> => {
        const itself = and(eq(identities.issuer, issuer), eq(identities.subject, subject));
        const found = db
          .select()
          .from(identities)
          .innerJoin(users, eq(identities.userId, users.id))
          .where(itself)
          .get();
        const known = found?.users;
        // Also when the claim is missing because groups were only just turned on.
        const alone = known !== undefined && isLastOwner(db, known.id, issuer);
        if (said === "missing" && !found?.identities.groupRole && !alone) return ok({ kind: "unsaid" });
        const allowed = said === "missing" ? null : said;
        if (known) {
          // Let in nowhere now, someone a group had let in may at most be what a refusal leaves.
          const groupRole = allowed === null ? found?.identities.groupRole && "viewer" : (allowed ?? null);
          db.update(identities)
            .set({ name: calledThere(name), groupRole })
            .where(itself)
            .run();
          const raised = allowed && found?.identities.linked && outranks(allowed, known.role);
          const role = raised ? known.role : allowed;
          if (role === undefined || role === known.role) return ok({ kind: "in", user: known, created: false });
          if (alone) return ok({ kind: "in", user: known, created: false, kept: true });
          return updateUser(db, known.id, { role: role ?? "viewer" }, issuer).andThen((user): R<SignedIn> =>
            role === null
              ? revokeUserAuth(db, user.id).map(() => ({ kind: "refused", user }))
              : ok({ kind: "in", user, created: false, was: known.role }),
          );
        }
        if (allowed === null) return ok({ kind: "refused" });
        const all = db.select({ name: users.name }).from(users).all();
        const taken = new Set(all.map((u) => u.name.toLowerCase()));
        const free = Array.from({ length: taken.size + 1 }, (_, i) => (i === 0 ? "" : String(i + 1)))
          .map((n) => userNameFrom(name ?? "").slice(0, USER_NAME_MAX - n.length) + n)
          .find((n) => !taken.has(n.toLowerCase()));
        const user = db
          .insert(users)
          .values({ name: free ?? secret(8), role: allowed ?? "viewer" })
          .returning()
          .get();
        db.insert(identities)
          .values({ issuer, subject, userId: user.id, name: calledThere(name), groupRole: allowed })
          .run();
        return ok({ kind: "in", user, created: true });
      })
      .immediate(),
  ).andThen((r) => r);

// Ends the login sessions that came from a provider, one (`sid`) or all of a
// person, and the web app's tokens in them. A TV or a connected app is a grant
// of its own. Rows go for the reason they do in revokeUserAuth.
const endProviderSessions = (
  db: Db,
  { issuer, userId, sid }: { issuer: string; userId?: number; sid?: string },
): number => {
  const of = (t: typeof sessions | typeof oauthTokens | typeof oauthCodes) =>
    and(
      eq(t.issuer, issuer),
      userId === undefined ? undefined : eq(t.userId, userId),
      sid === undefined ? undefined : eq(t.sid, sid),
    );
  const ended = db.delete(sessions).where(of(sessions)).returning().all().length;
  db.delete(oauthTokens)
    .where(and(of(oauthTokens), eq(oauthTokens.clientId, CLIENTS.web.id)))
    .run();
  db.update(oauthCodes)
    .set({ revokedAt: now() })
    .where(and(of(oauthCodes), eq(oauthCodes.clientId, CLIENTS.web.id), isNull(oauthCodes.revokedAt)))
    .run();
  return ended;
};

// What the provider's word that someone is signed out ends here: with `sid` that
// session, with `subject` alone everything of that person, TVs and apps too. With
// both, both must fit. Undefined when it is nobody here.
export const signOutAtProvider = (
  db: Db,
  issuer: string,
  { sid, subject }: { sid?: string; subject?: string },
): R<{ user?: string; sessions: number } | undefined> =>
  attempt(SCOPE, () =>
    db.$client
      .transaction((): R<{ user?: string; sessions: number } | undefined> => {
        const user =
          subject === undefined
            ? undefined
            : db
                .select()
                .from(identities)
                .innerJoin(users, eq(identities.userId, users.id))
                .where(and(eq(identities.issuer, issuer), eq(identities.subject, subject)))
                .get()?.users;
        if (subject !== undefined && !user) return ok(undefined);
        if (sid !== undefined) {
          const ended = endProviderSessions(db, { issuer, sid, userId: user?.id });
          return ok(ended === 0 ? undefined : { user: user?.name, sessions: ended });
        }
        if (!user) return ok(undefined);
        const had = db.select().from(sessions).where(eq(sessions.userId, user.id)).all().length;
        return revokeUserAuth(db, user.id).map(() => ({ user: user.name, sessions: had }));
      })
      .immediate(),
  ).andThen((r) => r);

// Adds the identity to someone signed in, by the rules of signInIdentity, except
// that a refusal leaves them as they were. `taken`: it is another user's.
// `raise`: it would give them a higher role. Whoever answered the provider need
// not be whoever asked for the link: an owner led into finishing someone else's
// would hand them their role.
export type Linked =
  | { kind: "linked"; user: User; was?: Role; kept?: true }
  | { kind: "refused" | "unsaid" | "taken" | "has-one" | "raise" };
export const linkIdentity = (
  db: Db,
  userId: number,
  { issuer, subject, name, role }: { issuer: string; subject: string; name?: string; role?: GroupRole },
): R<Linked> =>
  attempt(SCOPE, () =>
    db.$client
      .transaction((): R<Linked> => {
        const user = db.select().from(users).where(eq(users.id, userId)).get();
        if (!user) return err(fail(SCOPE, `no user ${userId}`));
        const at = db
          .select()
          .from(identities)
          .where(and(eq(identities.issuer, issuer), or(eq(identities.subject, subject), eq(identities.userId, userId))))
          .all();
        if (at.some((i) => i.subject === subject && i.userId !== userId)) return ok({ kind: "taken" });
        if (at.length > 0) return ok({ kind: "has-one" });
        if (role === "missing") return ok({ kind: "unsaid" });
        if (role === null) return ok({ kind: "refused" });
        if (role !== undefined && outranks(role, user.role)) return ok({ kind: "raise" });
        const add = () =>
          db
            .insert(identities)
            .values({ issuer, subject, userId, name: calledThere(name), linked: true, groupRole: role })
            .run();
        if (role === undefined || role === user.role) {
          add();
          return ok({ kind: "linked", user });
        }
        if (isLastOwner(db, userId, issuer)) {
          add();
          return ok({ kind: "linked", user, kept: true });
        }
        return updateUser(db, userId, { role }, issuer).map((updated) => {
          add();
          return { kind: "linked", user: updated, was: user.role };
        });
      })
      .immediate(),
  ).andThen((r) => r);

// Takes the identity away again, and what came from it: its login sessions and
// the web app's tokens in them, except the browser this is done in (`keep`),
// where the provider then has no more say. False when there was none.
export const unlinkIdentity = (
  db: Db,
  { userId, idHash }: Pick<Session, "userId" | "idHash">,
  issuer: string,
  keep: { family?: string },
): R<boolean> =>
  attempt(SCOPE, () =>
    db.$client
      .transaction(() => {
        const mine = and(eq(identities.issuer, issuer), eq(identities.userId, userId));
        if (db.delete(identities).where(mine).returning().all().length === 0) return false;
        const fromIt = { issuer: null, sid: null };
        db.update(sessions).set(fromIt).where(eq(sessions.idHash, idHash)).run();
        if (keep.family)
          db.update(oauthTokens)
            .set(fromIt)
            .where(and(eq(oauthTokens.codeId, keep.family), eq(oauthTokens.userId, userId)))
            .run();
        endProviderSessions(db, { issuer, userId });
        return true;
      })
      .immediate(),
  );

// The account at `issuer` that signs in as this user, if any.
export type Identity = Pick<typeof identities.$inferSelect, "name" | "linked" | "groupRole">;
export const identityOf = (db: Db, userId: number, issuer: string): R<Identity | undefined> =>
  attempt(SCOPE, () =>
    db
      .select({ name: identities.name, linked: identities.linked, groupRole: identities.groupRole })
      .from(identities)
      .where(and(eq(identities.userId, userId), eq(identities.issuer, issuer)))
      .get(),
  );
export const hasIdentity = (db: Db, userId: number, issuer: string): R<boolean> =>
  identityOf(db, userId, issuer).map((i) => i !== undefined);

// The way back in for an owner who cannot sign in: whoever has a terminal on the
// machine has the database anyway. Undefined when nobody of that name is an owner.
export const resetOwnerPassword = (db: Db, name: string, passwordHash: string): R<User | undefined> =>
  attempt(SCOPE, () =>
    db.$client
      .transaction((): R<User | undefined> => {
        const owner = db
          .select()
          .from(users)
          .where(and(eq(users.name, name), eq(users.role, "owner")))
          .get();
        return owner
          ? revokeUserAuth(db, owner.id).andThen(() => updateUser(db, owner.id, { passwordHash }))
          : ok(undefined);
      })
      .immediate(),
  ).andThen((r) => r);

// ---- login sessions (the authorization server's own cookie) ----------------

export type ProviderSession = Pick<Session, "issuer" | "sid">;

// Returns the raw id for the cookie; only its hash is stored.
export const createSession = (
  db: Db,
  userId: number,
  ttl: Temporal.Duration,
  provider?: ProviderSession,
): R<string> => {
  const raw = secret();
  return attempt(SCOPE, () => {
    db.insert(sessions)
      .values({ idHash: digest(raw), userId, expiresAt: later(now(), ttl), ...provider })
      .run();
    return raw;
  });
};

// The same after a password was right: undefined when another took its place
// meanwhile, as checking one takes a while.
export const createPasswordSession = (
  db: Db,
  checked: Pick<User, "id" | "passwordHash">,
  ttl: Temporal.Duration,
): R<string | undefined> =>
  attempt(SCOPE, () =>
    db.$client
      .transaction(() =>
        getUser(db, checked.id).andThen((user): R<string | undefined> =>
          user?.passwordHash && user.passwordHash === checked.passwordHash
            ? createSession(db, user.id, ttl)
            : ok(undefined),
        ),
      )
      .immediate(),
  ).andThen((r) => r);

// Makes a change on behalf of a sign-in, only if that still stands: signing out
// everywhere may come from another process (`skoop claim`) at any moment.
export const inSession = <T>(db: Db, s: Pick<Session, "idHash">, change: () => R<T>): R<T | undefined> =>
  attempt(SCOPE, () =>
    db.$client
      .transaction((): R<T | undefined> => {
        const stands = db.select().from(sessions).where(eq(sessions.idHash, s.idHash)).get() !== undefined;
        return stands ? change() : ok(undefined);
      })
      .immediate(),
  ).andThen((r) => r);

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

export const insertCode = (db: Db, c: Omit<OAuthCode, "revokedAt" | "resource" | "issuer" | "sid">): R<void> =>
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

// The authorization request's resources (RFC 8707) and the provider session it
// was made in, set once the code exists: the library issues codes without them.
export const annotateCode = (
  db: Db,
  code: string,
  { issuer, sid, resource }: ProviderSession & { resource?: string },
): R<void> =>
  attempt(SCOPE, () => {
    db.update(oauthCodes)
      .set({ issuer, sid, resource })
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
// that opened the family stamps it afterwards (setTokenDevice). Its resources,
// provider session and grant time come from the family too, and the first
// token's from the authorization code (`codeId` is the raw code).
// False, and no token, when nothing is left of what it follows from: the family,
// or the code that opens it. Signing out everywhere takes those away.
export const insertToken = (
  db: Db,
  t: Omit<OAuthToken, "revokedAt" | "createdAt" | "device" | "resource" | "grantedAt" | "issuer" | "sid">,
): R<boolean> =>
  attempt(SCOPE, () =>
    db.$client
      .transaction(() => {
        const { codeId } = t;
        const family = codeId
          ? db
              .select({
                device: oauthTokens.device,
                resource: oauthTokens.resource,
                issuer: oauthTokens.issuer,
                sid: oauthTokens.sid,
                grantedAt: oauthTokens.grantedAt,
              })
              .from(oauthTokens)
              .where(eq(oauthTokens.codeId, codeId))
              .get()
          : undefined;
        const code =
          codeId && !family
            ? db
                .select({ resource: oauthCodes.resource, issuer: oauthCodes.issuer, sid: oauthCodes.sid })
                .from(oauthCodes)
                .where(and(eq(oauthCodes.code, digest(codeId)), isNull(oauthCodes.revokedAt)))
                .get()
            : undefined;
        // A device code's family is its hash, not the code itself.
        const device = () =>
          db
            .select()
            .from(oauthDeviceCodes)
            .where(eq(oauthDeviceCodes.deviceCode, codeId ?? ""))
            .get();
        if (codeId && !family && !code && !device()) return false;
        db.insert(oauthTokens)
          .values({
            ...t,
            device: family?.device ?? null,
            resource: (family ?? code)?.resource ?? null,
            issuer: (family ?? code)?.issuer ?? null,
            sid: (family ?? code)?.sid ?? null,
            grantedAt: family ? family.grantedAt : now(),
          })
          .run();
        return true;
      })
      .immediate(),
  );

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
// and any code not yet redeemed, which would open a new one. False when there
// was nothing live.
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

// Signs the user out everywhere: login sessions, every token family of every
// client, codes not yet redeemed and TV sign-ins approved but not yet collected.
// The tokens' rows go rather than being revoked: a refresh under way has just
// revoked its own, and could not tell this from that (insertToken).
export const revokeUserAuth = (db: Db, userId: number): R<void> =>
  attempt(SCOPE, () => {
    db.$client
      .transaction(() => {
        db.delete(sessions).where(eq(sessions.userId, userId)).run();
        db.delete(oauthDeviceCodes).where(eq(oauthDeviceCodes.userId, userId)).run();
        db.update(oauthCodes)
          .set({ revokedAt: now() })
          .where(and(eq(oauthCodes.userId, userId), isNull(oauthCodes.revokedAt)))
          .run();
        db.delete(oauthTokens).where(eq(oauthTokens.userId, userId)).run();
      })
      .immediate();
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

// The family of an access token, for the browser that holds it.
export const familyOf = (db: Db, id: string): R<string | undefined> =>
  attempt(
    SCOPE,
    () =>
      db.select({ codeId: oauthTokens.codeId }).from(oauthTokens).where(eq(oauthTokens.id, id)).get()?.codeId ??
      undefined,
  );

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
