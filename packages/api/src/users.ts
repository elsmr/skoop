import { invalid, RESOURCES } from "@skoop/contract";
import {
  type AppGrant,
  CLIENTS,
  createUser,
  deleteUser,
  getUser,
  hashPassword,
  isScope,
  listAppGrants,
  listUsers,
  revokeAppGrants,
  revokeUserAuth,
  updateUser,
  type User,
  listDeviceSessions,
  revokeOwnFamily,
} from "@skoop/core";
import type * as T from "@skoop/contract";
import type { Ctx } from "./api";
import { me, missing } from "./http";
import type { Handlers } from "./ops";
import { attemptAsync, errAsync, fail, lift, okAsync, type RA } from "@skoop/std/result";

const userView = (u: User): T.UserView => ({
  id: u.id,
  name: u.name,
  role: u.role,
  createdAt: u.createdAt.toString(),
});

// A grant's resources were checked against this server's at the token
// endpoint, so the path alone names one; the origin itself names them all.
const reached = (uris: string[]): T.AppGrantView["resources"] => {
  const paths = uris.map((u) => (URL.canParse(u) ? new URL(u).pathname : ""));
  return RESOURCES.filter((r) => paths.includes("/") || paths.includes(`/${r}`));
};
const appView = (g: AppGrant): T.AppGrantView => ({
  client: g.clientId,
  ...(g.registered?.name ? { name: g.registered.name } : {}),
  verified: g.registered === undefined,
  resources: reached(g.resource),
  scopes: g.scope.filter(isScope),
  grantedAt: g.grantedAt.toString(),
  lastUsed: g.lastUsed.toString(),
});

export const userHandlers = (
  ctx: Ctx,
): Pick<
  Handlers,
  | "me"
  | "getPrefs"
  | "updatePrefs"
  | "listDevices"
  | "revokeDevice"
  | "listApps"
  | "revokeApp"
  | "listUserApps"
  | "revokeUserApp"
  | "listUsers"
  | "createUser"
  | "updateUser"
  | "deleteUser"
> => {
  const { db } = ctx;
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
  const apps = (id: number) => lift(listAppGrants(db, id)).map((all) => all.map(appView));
  // Refresh tokens stop at once; an access token is a JWT and lives out its
  // auth.access_minutes.
  const revokeApp = (id: number, client: string): RA<{ ok: true }> =>
    lift(revokeAppGrants(db, id, client)).andThen((done): RA<{ ok: true }> =>
      done ? okAsync({ ok: true }) : errAsync(fail("not-found", "no such app")),
    );
  return {
    // Who the token belongs to; a TV shows it on its settings screen.
    me: ({ caller }) =>
      me(caller)
        .andThen((id) => lift(getUser(db, id)))
        .andThen((u) => (u ? okAsync({ name: u.name, role: u.role }) : errAsync(missing("no such user")))),
    // The signed-in user's own choices; a partial body changes only the keys it names.
    getPrefs: ({ caller }) =>
      me(caller)
        .andThen((id) => lift(getUser(db, id)))
        .map((u) => u?.prefs ?? {}),
    updatePrefs: ({ caller, body: patch }) =>
      me(caller).andThen((id) =>
        lift(getUser(db, id)).andThen((u) =>
          u
            ? lift(updateUser(db, id, { prefs: { ...u.prefs, ...patch } })).map((r) => r.prefs)
            : errAsync(fail("not-found", `no user ${id}`)),
        ),
      ),
    // TVs signed in as this user. Revoking one takes effect at its next token
    // refresh, within auth.access_minutes.
    listDevices: ({ caller }) =>
      me(caller)
        .andThen((id) => lift(listDeviceSessions(db, id, CLIENTS.tv.id)))
        .map((rows) =>
          rows.map((r): T.DeviceSessionView => ({
            family: r.family,
            device: r.device,
            lastActive: r.lastActive.toString(),
          })),
        ),
    revokeDevice: ({ caller, params }) =>
      me(caller)
        .andThen((id) => lift(revokeOwnFamily(db, id, params.family)))
        .andThen((done): RA<{ ok: true }> =>
          done ? okAsync({ ok: true }) : errAsync(fail("not-found", "no such device")),
        ),
    listApps: ({ caller }) => me(caller).andThen(apps),
    revokeApp: ({ caller, query }) => me(caller).andThen((id) => revokeApp(id, query.client)),
    listUserApps: ({ params }) => user(params.id).andThen((u) => apps(u.id)),
    revokeUserApp: ({ params, query }) => user(params.id).andThen((u) => revokeApp(u.id, query.client)),
    listUsers: () => lift(listUsers(db)).map((all) => all.map(userView)),
    createUser: ({ body: p }) =>
      attemptAsync("api", hashPassword(p.password))
        .andThen((passwordHash) => lift(createUser(db, { name: p.name, role: p.role, passwordHash })))
        .map(userView),
    updateUser: ({ params, body: p }) =>
      user(params.id)
        .andThen((u) =>
          keepsAnOwner(u.id, p.role ?? u.role)
            .andThen(() => hashed(p.password))
            .andThen((passwordHash) =>
              lift(
                updateUser(db, u.id, {
                  ...(p.name !== undefined && { name: p.name }),
                  ...(p.role !== undefined && { role: p.role }),
                  ...(passwordHash !== undefined && { passwordHash }),
                }),
              ).andThen((updated) =>
                // Whoever held the old password is signed out everywhere, this browser included.
                passwordHash === undefined ? okAsync(updated) : lift(revokeUserAuth(db, u.id)).map(() => updated),
              ),
            ),
        )
        .map(userView),
    deleteUser: ({ params }) =>
      user(params.id)
        .andThen((u) => keepsAnOwner(u.id).andThen(() => lift(deleteUser(db, u.id))))
        .map((deleted) => ({ deleted })),
  };
};
