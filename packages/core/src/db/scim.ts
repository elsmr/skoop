import { and, asc, count, eq, inArray, type SQL, sql } from "drizzle-orm";
import { invalid, type Role } from "@skoop/contract";
import { attempt, err, fail, ok, type R } from "@skoop/std/result";
import { comparableName } from "../auth";
import { addNamed, followGroups, isLastOwner, printable, type RoleOf, scimGroupsOf, updateUser } from "./auth";
import type { Db } from "./index";
import { identities, scimGroups, scimMembers, scimUsers, type ScimGroupRow, type ScimUserRow, users } from "./schema";

// What the provider at `issuer` has sent over SCIM, and what comes of it here. Every
// change is one transaction, and looks for what is wrong with it before it writes
// anything: an `err` given back does not undo.

const SCOPE = "db.scim";
const now = () => Temporal.Now.instant();
// So that pages follow on each other, also of what came in the same moment.
const inOrderAdded = (table: typeof scimUsers | typeof scimGroups) => sql`${table}.rowid`;

// What became of someone here, for the log. `kept`: their groups say less than owner, or
// nothing, but there is no other owner.
export type ScimChange = { user: string } & (
  | { what: "made" | "taken over" | "changed" | "taken out" }
  | { what: "turned"; to: "on" | "off"; by: "groups" | "provider" }
  | { what: "role"; from: Role; to: Role }
  | { what: "kept" }
);
// `changed`: anything was written that the provider would see.
export type ScimDone<T> = { row: T; changed: boolean; changes: ScimChange[] };
export type ScimUser = ScimUserRow & {
  // What the provider last said. An owner here, or their groups, may keep them out all the same.
  active: boolean;
};
export type ScimGroup = ScimGroupRow & { members: string[] };
export type ScimPage<T> = { rows: T[]; total: number };

const gone = (what: string) => err(fail("not-found", `no such ${what}`));
const taken = (what: string) => err(invalid(what, "uniqueness"));
const within = <T>(db: Db, change: () => R<T>): R<T> =>
  attempt(SCOPE, () => db.$client.transaction(change).immediate()).andThen((r) => r);
// Each in turn, up to the first that fails.
const eachOf = <A, T>(all: A[], one: (a: A) => R<T[]>): R<T[]> =>
  all.reduce<R<T[]>>((done, a) => done.andThen((before) => one(a).map((more) => [...before, ...more])), ok([]));

// ---- people ------------------------------------------------------------------

type Wanted = { userName?: string; externalId?: string };
const usersWhere = (issuer: string, { userName, externalId }: Wanted) =>
  and(
    eq(scimUsers.issuer, issuer),
    userName === undefined ? undefined : eq(scimUsers.userNameKey, comparableName(userName)),
    externalId === undefined ? undefined : eq(scimUsers.externalId, externalId),
  );
const usersBy = (db: Db, where: SQL | undefined, page: { offset: number; limit: number }): ScimUser[] =>
  db
    .select({ row: scimUsers, offBy: users.offBy })
    .from(scimUsers)
    .innerJoin(users, eq(users.id, scimUsers.userId))
    .where(where)
    .orderBy(inOrderAdded(scimUsers))
    .limit(page.limit)
    .offset(page.offset)
    .all()
    .map(({ row, offBy }) => ({ ...row, active: !offBy.includes("provider") }));
const userAt = (db: Db, issuer: string, id: string): ScimUser | undefined =>
  usersBy(db, and(eq(scimUsers.issuer, issuer), eq(scimUsers.id, id)), { offset: 0, limit: 1 })[0];

export const listScimUsers = (
  db: Db,
  issuer: string,
  { offset, limit, ...wanted }: Wanted & { offset: number; limit: number },
): R<ScimPage<ScimUser>> =>
  attempt(SCOPE, () => {
    const where = usersWhere(issuer, wanted);
    const total = db.select({ n: count() }).from(scimUsers).where(where).get()?.n ?? 0;
    return { rows: usersBy(db, where, { offset, limit }), total };
  });
export const getScimUser = (db: Db, issuer: string, id: string): R<ScimUser> =>
  attempt(SCOPE, () => userAt(db, issuer, id)).andThen((u) => (u ? ok(u) : gone("user")));
const sentAlready = (db: Db, issuer: string, userId: number): boolean =>
  usersBy(db, and(eq(scimUsers.issuer, issuer), eq(scimUsers.userId, userId)), { offset: 0, limit: 1 }).length > 0;
export const isInScim = (db: Db, issuer: string, userId: number): R<boolean> =>
  attempt(SCOPE, () => sentAlready(db, issuer, userId));

const personOf = (db: Db, userId: number) => db.select().from(users).where(eq(users.id, userId)).get();
// Who signs in at the provider with this subject.
const signedInBy = (db: Db, issuer: string, subject: string) =>
  db
    .select()
    .from(identities)
    .where(and(eq(identities.issuer, issuer), eq(identities.subject, subject)))
    .get();
const identityHere = (db: Db, issuer: string, userId: number) =>
  db
    .select()
    .from(identities)
    .where(and(eq(identities.issuer, issuer), eq(identities.userId, userId)))
    .get();
const tie = (db: Db, issuer: string, subject: string, userId: number, userName: string) =>
  db
    .insert(identities)
    .values({ issuer, subject, userId, name: printable(userName) })
    .run();

// The provider's own word on whether they are on. Refused for the last owner.
const turnByProvider = (db: Db, userId: number, active: boolean, issuer: string): R<ScimChange[]> => {
  const person = personOf(db, userId);
  if (!person || person.offBy.includes("provider") === !active) return ok([]);
  return updateUser(db, userId, { turn: active ? { on: ["provider"] } : { off: "provider" } }, issuer).map((after) => [
    { what: "turned", user: after.name, to: active ? "on" : "off", by: "provider" },
  ]);
};

// The role their groups give, where those decide it (`roleOf`).
const follow = (db: Db, issuer: string, userId: number, roleOf: RoleOf | undefined): R<ScimChange[]> => {
  const person = personOf(db, userId);
  if (!roleOf || !person) return ok([]);
  return scimGroupsOf(db, issuer, userId).andThen((groups) => {
    const allowed = roleOf(groups ?? []);
    const identity = identityHere(db, issuer, userId);
    return followGroups(db, person, { allowed, linked: identity?.linked, issuer }).map((done): ScimChange[] => {
      // What an owner may raise a linked account to, as at a sign-in.
      const groupRole = allowed ?? (identity?.groupRole ? "viewer" : null);
      if (identity && identity.groupRole !== groupRole)
        db.update(identities)
          .set({ groupRole })
          .where(and(eq(identities.issuer, issuer), eq(identities.userId, userId)))
          .run();
      const user = person.name;
      return [
        ...(done.turned ? [{ what: "turned" as const, user, to: done.turned, by: "groups" as const }] : []),
        ...(done.was ? [{ what: "role" as const, user, from: done.was, to: done.user.role }] : []),
        ...(done.kept ? [{ what: "kept" as const, user }] : []),
      ];
    });
  });
};
const settled = (db: Db, issuer: string, id: string, rest: Omit<ScimDone<ScimUser>, "row">): R<ScimDone<ScimUser>> => {
  const row = userAt(db, issuer, id);
  return row ? ok({ row, ...rest }) : gone("user");
};

export type ScimUserInput = { userName: string; externalId?: string; active?: boolean };
const LAST_OWNER = "the last owner who can sign in cannot be turned off";
const clashing = (db: Db, issuer: string, { userName, externalId }: ScimUserInput, self?: string) => {
  const other = (wanted: Wanted) =>
    usersBy(db, usersWhere(issuer, wanted), { offset: 0, limit: 2 }).some((u) => u.id !== self);
  if (other({ userName })) return "another user has this userName";
  return externalId !== undefined && other({ externalId }) ? "another user has this externalId" : undefined;
};

// `externalId` is who signs in at the provider (OpenID Connect's `sub`), so whoever does
// so here already is taken over, with all that is theirs. Nobody is by a name.
export const addScimUser = (
  db: Db,
  issuer: string,
  given: ScimUserInput,
  roleOf: RoleOf | undefined,
): R<ScimDone<ScimUser>> =>
  within(db, () => {
    const { userName, externalId, active = true } = given;
    const clash = clashing(db, issuer, given);
    if (clash) return taken(clash);
    const known = externalId === undefined ? undefined : signedInBy(db, issuer, externalId);
    if (known && sentAlready(db, issuer, known.userId)) return taken("another user signs in with this externalId");
    if (known && !active && isLastOwner(db, known.userId, issuer)) return err(invalid(LAST_OWNER, "last_owner"));
    const userId = known?.userId ?? addNamed(db, userName, "viewer").id;
    if (!known && externalId !== undefined) tie(db, issuer, externalId, userId, userName);
    const at = now();
    const { id } = db
      .insert(scimUsers)
      .values({
        issuer,
        externalId,
        userId,
        userName,
        userNameKey: comparableName(userName),
        created: at,
        modified: at,
      })
      .returning()
      .get();
    const user = personOf(db, userId)?.name ?? "";
    return turnByProvider(db, userId, active, issuer).andThen((turned) =>
      follow(db, issuer, userId, roleOf).andThen((followed) =>
        settled(db, issuer, id, {
          changed: true,
          changes: [{ what: known ? "taken over" : "made", user }, ...turned, ...followed],
        }),
      ),
    );
  });

// What is left out stays as it is: a client that says nothing about `active` has not
// asked for anyone to be let in. An `externalId`, once there, is for good: another one
// would hand the account, and its role, to somebody else.
export const replaceScimUser = (
  db: Db,
  issuer: string,
  id: string,
  given: ScimUserInput,
  roleOf: RoleOf | undefined,
): R<ScimDone<ScimUser>> =>
  within(db, () => {
    const row = userAt(db, issuer, id);
    if (!row) return gone("user");
    const { userName, externalId = row.externalId ?? undefined, active = row.active } = given;
    if (row.externalId !== null && externalId !== row.externalId)
      return err(invalid("externalId cannot change once it is set; delete the user and create another", "mutability"));
    const clash = clashing(db, issuer, given, id);
    if (clash) return taken(clash);
    const arrives = row.externalId === null ? externalId : undefined;
    const holder = arrives === undefined ? undefined : signedInBy(db, issuer, arrives);
    if (holder && holder.userId !== row.userId) return taken("another user signs in with this externalId");
    if (arrives !== undefined && !holder && identityHere(db, issuer, row.userId))
      return taken("this user signs in with another externalId");
    const person = personOf(db, row.userId);
    // Given here, not by the provider: whoever it names would walk into it.
    if (arrives !== undefined && !holder && (person?.passwordHash || (!roleOf && person?.role !== "viewer")))
      return taken("this user has a password or a role here; they can link their account themselves");
    const edited = userName !== row.userName || arrives !== undefined;
    const changed = edited || active !== row.active;
    // First, as it is the one change that may be refused.
    return turnByProvider(db, row.userId, active, issuer).andThen((turned) => {
      if (arrives !== undefined && !holder) tie(db, issuer, arrives, row.userId, userName);
      if (changed)
        db.update(scimUsers)
          .set({ userName, userNameKey: comparableName(userName), externalId, modified: now() })
          .where(eq(scimUsers.id, id))
          .run();
      return follow(db, issuer, row.userId, roleOf).andThen((followed) =>
        settled(db, issuer, id, {
          changed,
          changes: [
            ...(edited ? [{ what: "changed" as const, user: personOf(db, row.userId)?.name ?? "" }] : []),
            ...turned,
            ...followed,
          ],
        }),
      );
    });
  });

// Out of what the provider sees, and turned off here with everything of theirs kept:
// the same `externalId` sent again finds them, under a new id.
export const removeScimUser = (db: Db, issuer: string, id: string): R<ScimChange[]> =>
  within(db, () => {
    const row = userAt(db, issuer, id);
    if (!row) return gone("user");
    return turnByProvider(db, row.userId, false, issuer).map((turned) => {
      const groups = db.select().from(scimMembers).where(eq(scimMembers.memberId, id)).all();
      db.update(scimGroups)
        .set({ modified: now() })
        .where(
          inArray(
            scimGroups.id,
            groups.map((g) => g.groupId),
          ),
        )
        .run();
      db.delete(scimUsers).where(eq(scimUsers.id, id)).run();
      return [...turned, { what: "taken out", user: personOf(db, row.userId)?.name ?? "" }];
    });
  });

// ---- groups ------------------------------------------------------------------

const membersOf = (db: Db, groupIds: string[]): Map<string, string[]> => {
  const all = db
    .select()
    .from(scimMembers)
    .where(inArray(scimMembers.groupId, groupIds))
    .orderBy(asc(scimMembers.memberId))
    .all();
  return new Map([...Map.groupBy(all, (m) => m.groupId)].map(([id, ms]) => [id, ms.map((m) => m.memberId)]));
};
const groupsBy = (db: Db, where: SQL | undefined, page?: { offset: number; limit: number }): ScimGroup[] => {
  const found = db.select().from(scimGroups).where(where).orderBy(inOrderAdded(scimGroups)).$dynamic();
  const rows = page ? found.limit(page.limit).offset(page.offset).all() : found.all();
  const members = membersOf(
    db,
    rows.map((g) => g.id),
  );
  return rows.map((g) => ({ ...g, members: members.get(g.id) ?? [] }));
};
const groupAt = (db: Db, issuer: string, id: string): ScimGroup | undefined =>
  groupsBy(db, and(eq(scimGroups.issuer, issuer), eq(scimGroups.id, id)))[0];

type WantedGroup = { displayName?: string; externalId?: string };
export const listScimGroups = (
  db: Db,
  issuer: string,
  { offset, limit, displayName, externalId }: WantedGroup & { offset: number; limit: number },
): R<ScimPage<ScimGroup>> =>
  attempt(SCOPE, () => {
    const where = and(
      eq(scimGroups.issuer, issuer),
      externalId === undefined ? undefined : eq(scimGroups.externalId, externalId),
    );
    if (displayName === undefined)
      return {
        rows: groupsBy(db, where, { offset, limit }),
        total: db.select({ n: count() }).from(scimGroups).where(where).get()?.n ?? 0,
      };
    // Without case (RFC 7643 8.7.1), which SQLite knows only of ASCII.
    const named = db
      .select()
      .from(scimGroups)
      .where(where)
      .orderBy(inOrderAdded(scimGroups))
      .all()
      .filter((g) => comparableName(g.displayName) === comparableName(displayName));
    const ids = named.slice(offset, offset + limit).map((g) => g.id);
    return { rows: ids.length ? groupsBy(db, inArray(scimGroups.id, ids)) : [], total: named.length };
  });
export const getScimGroup = (db: Db, issuer: string, id: string): R<ScimGroup> =>
  attempt(SCOPE, () => groupAt(db, issuer, id)).andThen((g) => (g ? ok(g) : gone("group")));

export type ScimGroupInput = { displayName: string; externalId?: string; members: string[] };
const checkedGroup = (db: Db, issuer: string, given: ScimGroupInput, self?: string): R<string[]> => {
  const { externalId } = given;
  const same = and(eq(scimGroups.issuer, issuer), eq(scimGroups.externalId, externalId ?? ""));
  if (externalId !== undefined && groupsBy(db, same).some((g) => g.id !== self))
    return taken("another group has this externalId");
  const known = new Set(
    db
      .select({ id: scimUsers.id })
      .from(scimUsers)
      .where(eq(scimUsers.issuer, issuer))
      .all()
      .map((u) => u.id),
  );
  const members = [...new Set(given.members)];
  const unknown = members.find((m) => !known.has(m));
  return unknown === undefined
    ? ok(members)
    : err(invalid(`no user has the id ${JSON.stringify(unknown.slice(0, 100))}`, "invalidValue"));
};
const join = (db: Db, groupId: string, memberIds: string[]) => {
  for (const memberId of memberIds) db.insert(scimMembers).values({ groupId, memberId }).run();
};
const followAll = (db: Db, issuer: string, memberIds: string[], roleOf: RoleOf | undefined): R<ScimChange[]> => {
  if (!roleOf || memberIds.length === 0) return ok([]);
  const wanted = new Set(memberIds);
  const people = db
    .select({ id: scimUsers.id, userId: scimUsers.userId })
    .from(scimUsers)
    .where(eq(scimUsers.issuer, issuer))
    .all()
    .filter((u) => wanted.has(u.id));
  return eachOf(people, (u) => follow(db, issuer, u.userId, roleOf));
};

export const addScimGroup = (
  db: Db,
  issuer: string,
  given: ScimGroupInput,
  roleOf: RoleOf | undefined,
): R<ScimDone<ScimGroup>> =>
  within(db, () =>
    checkedGroup(db, issuer, given).andThen((members) => {
      const at = now();
      const { displayName, externalId } = given;
      const { id } = db
        .insert(scimGroups)
        .values({ issuer, displayName, externalId, created: at, modified: at })
        .returning()
        .get();
      join(db, id, members);
      return followAll(db, issuer, members, roleOf).andThen((changes) => {
        const row = groupAt(db, issuer, id);
        return row ? ok({ row, changed: true, changes }) : gone("group");
      });
    }),
  );

export const replaceScimGroup = (
  db: Db,
  issuer: string,
  id: string,
  given: ScimGroupInput,
  roleOf: RoleOf | undefined,
): R<ScimDone<ScimGroup>> =>
  within(db, () => {
    const was = groupAt(db, issuer, id);
    if (!was) return gone("group");
    return checkedGroup(db, issuer, given, id).andThen((members): R<ScimDone<ScimGroup>> => {
      const { displayName, externalId = was.externalId ?? undefined } = given;
      const [before, after] = [new Set(was.members), new Set(members)];
      const left = was.members.filter((m) => !after.has(m));
      const joined = members.filter((m) => !before.has(m));
      const renamed = displayName !== was.displayName;
      if (!renamed && left.length + joined.length === 0 && externalId === (was.externalId ?? undefined))
        return ok({ row: was, changed: false, changes: [] });
      db.update(scimGroups).set({ displayName, externalId, modified: now() }).where(eq(scimGroups.id, id)).run();
      for (const m of left)
        db.delete(scimMembers)
          .where(and(eq(scimMembers.groupId, id), eq(scimMembers.memberId, m)))
          .run();
      join(db, id, joined);
      return followAll(db, issuer, [...left, ...(renamed ? members : joined)], roleOf).andThen((changes) => {
        const row = groupAt(db, issuer, id);
        return row ? ok({ row, changed: true, changes }) : gone("group");
      });
    });
  });

export const removeScimGroup = (
  db: Db,
  issuer: string,
  id: string,
  roleOf: RoleOf | undefined,
): R<{ displayName: string; changes: ScimChange[] }> =>
  within(db, () => {
    const was = groupAt(db, issuer, id);
    if (!was) return gone("group");
    db.delete(scimGroups).where(eq(scimGroups.id, id)).run();
    return followAll(db, issuer, was.members, roleOf).map((changes) => ({ displayName: was.displayName, changes }));
  });

// Everyone by the groups they are in, for when what those give was changed in the config.
export const settleScim = (db: Db, issuer: string, roleOf: RoleOf | undefined): R<ScimChange[]> =>
  within(db, () =>
    eachOf(
      roleOf
        ? db.select().from(scimUsers).where(eq(scimUsers.issuer, issuer)).orderBy(inOrderAdded(scimUsers)).all()
        : [],
      (u) => follow(db, issuer, u.userId, roleOf),
    ),
  );
