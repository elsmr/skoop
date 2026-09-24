import type { BunRequest } from "bun";
import {
  invalid,
  attemptAsync,
  CLIENTS,
  createUser,
  deleteUser,
  getUser,
  hashPassword,
  listUsers,
  PASSWORD_MIN,
  ROLES,
  updateUser,
  USER_NAME,
  USER_NAME_MAX,
  type User,
  UserPrefs,
  errAsync,
  fail,
  lift,
  listDeviceSessions,
  okAsync,
  type RA,
  ResultAsync,
  revokeOwnFamily,
} from "@skoop/core";
import * as v from "valibot";
import type * as T from "./types";
import type { Ctx } from "./api";
import { body, idOf, me, missing } from "./http";

const UserName = v.pipe(v.string(), v.minLength(1), v.maxLength(USER_NAME_MAX), v.regex(USER_NAME));
const Password = v.pipe(v.string(), v.minLength(PASSWORD_MIN));
const NewUser = v.object({ name: UserName, role: v.picklist(ROLES), password: Password });
const UserPatch = v.object({
  name: v.optional(UserName),
  role: v.optional(v.picklist(ROLES)),
  password: v.optional(Password),
});
const userView = (u: User): T.UserView => ({
  id: u.id,
  name: u.name,
  role: u.role,
  createdAt: u.createdAt.toString(),
});

export const userRoutes = (ctx: Ctx) => {
  const { db, guard, respond } = ctx;
  const user = (id: number): RA<User> =>
    lift(getUser(db, id)).andThen((u) => (u ? okAsync(u) : errAsync(missing(`no user ${id}`))));
  // The install must keep someone who can manage it.
  const keepsAnOwner = (id: number, nextRole?: T.UserView["role"]): RA<void> =>
    lift(listUsers(db)).andThen((all) => {
      const owners = all.filter((u) => u.role === "owner");
      const losing = owners.some((u) => u.id === id) && nextRole !== "owner";
      return losing && owners.length === 1
        ? errAsync(invalid("the last owner cannot be removed or demoted", "last_owner"))
        : okAsync();
    });
  const hashed = (password: string | undefined): RA<string | undefined> =>
    password === undefined ? okAsync(undefined) : attemptAsync("api", hashPassword(password));
  return {
    // Who the token belongs to; a TV shows it on its settings screen.
    "/api/me": {
      GET: guard("account", (_req, _srv, caller) =>
        respond(
          me(caller)
            .andThen((id) => lift(getUser(db, id)))
            .andThen((u) => (u ? okAsync({ name: u.name, role: u.role }) : errAsync(missing("no such user")))),
        ),
      ),
    },
    // The signed-in user's own choices; a partial body changes only the keys it names.
    "/api/me/prefs": {
      GET: guard("account", (_req, _srv, caller) =>
        respond(
          me(caller)
            .andThen((id) => lift(getUser(db, id)))
            .map((u) => u?.prefs ?? {}),
        ),
      ),
      PATCH: guard("account", (req: Request, _srv, caller) =>
        respond(
          ResultAsync.combine([me(caller), body(req, v.partial(UserPrefs))]).andThen(([id, patch]) =>
            lift(getUser(db, id)).andThen((u) =>
              u
                ? lift(updateUser(db, id, { prefs: { ...u.prefs, ...patch } })).map((r) => r.prefs)
                : errAsync(fail("not-found", `no user ${id}`)),
            ),
          ),
        ),
      ),
    },
    // TVs signed in as this user. Revoking one takes effect at its next token
    // refresh, within auth.access_minutes.
    "/api/me/devices": {
      GET: guard("account", (_req, _srv, caller) =>
        respond(
          me(caller)
            .andThen((id) => lift(listDeviceSessions(db, id, CLIENTS.tv.id)))
            .map((rows) =>
              rows.map((r): T.DeviceSessionView => ({
                family: r.family,
                device: r.device,
                lastActive: r.lastActive.toString(),
              })),
            ),
        ),
      ),
    },
    "/api/me/devices/:family": {
      DELETE: guard("account", (req: BunRequest<"/api/me/devices/:family">, _srv, caller) =>
        respond(
          me(caller)
            .andThen((id) => lift(revokeOwnFamily(db, id, decodeURIComponent(req.params.family))))
            .andThen((done) => (done ? okAsync({ ok: true }) : errAsync(fail("not-found", "no such device")))),
        ),
      ),
    },
    "/api/users": {
      GET: guard("users:read", () => respond(lift(listUsers(db)).map((all) => all.map(userView)))),
      POST: guard("users:write", (req: Request) =>
        respond(
          body(req, NewUser).andThen((p) =>
            attemptAsync("api", hashPassword(p.password))
              .andThen((passwordHash) => lift(createUser(db, { name: p.name, role: p.role, passwordHash })))
              .map(userView),
          ),
        ),
      ),
    },
    "/api/users/:id": {
      PATCH: guard("users:write", (req: BunRequest<"/api/users/:id">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(user)
            .andThen((u) =>
              body(req, UserPatch).andThen((p) =>
                keepsAnOwner(u.id, p.role ?? u.role)
                  .andThen(() => hashed(p.password))
                  .andThen((passwordHash) =>
                    lift(
                      updateUser(db, u.id, {
                        ...(p.name !== undefined && { name: p.name }),
                        ...(p.role !== undefined && { role: p.role }),
                        ...(passwordHash !== undefined && { passwordHash }),
                      }),
                    ),
                  ),
              ),
            )
            .map(userView),
        ),
      ),
      DELETE: guard("users:write", (req: BunRequest<"/api/users/:id">) =>
        respond(
          lift(idOf(req.params.id))
            .andThen(user)
            .andThen((u) => keepsAnOwner(u.id).andThen(() => lift(deleteUser(db, u.id))))
            .map((deleted) => ({ deleted })),
        ),
      ),
    },
  };
};
