import { invalid, RESOURCES } from "@skoop/contract";
import {
  type AppGrant,
  CLIENTS,
  createUser,
  deleteUser,
  getUser,
  hashPassword,
  identityOf,
  isInScim,
  isScope,
  listAppGrants,
  listUsers,
  log,
  outranks,
  revokeAppGrants,
  revokeUserAuth,
  rolesFromGroups,
  scimRoleOf,
  updateUser,
  type User,
  listDeviceSessions,
  revokeOwnFamily,
} from "@skoop/core";
import type * as T from "@skoop/contract";
import type { Ctx } from "./api";
import { me, missing } from "./http";
import { signsInAt } from "./oauth";
import type { Handlers } from "./ops";
import { attemptAsync, err, errAsync, fail, lift, ok, okAsync, type R, type RA, Result } from "@skoop/std/result";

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
  | "getProvider"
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
  const { oidc, scim } = ctx.config.auth;
  // Whether the provider has sent them over SCIM, and so turns them off and on.
  const sentHere = (id: number) => (oidc && scim ? isInScim(db, oidc.issuer, id) : ok(false));
  const byMembership = scimRoleOf(ctx.config) !== undefined;
  const userView = (u: User): R<T.UserView> =>
    Result.combine([oidc ? identityOf(db, u.id, oidc.issuer) : ok(undefined), sentHere(u.id)]).map(([there, sent]) => {
      const grouped = oidc !== undefined && ((sent && byMembership) || (there !== undefined && rolesFromGroups(oidc)));
      // An owner can turn anyone off, but turn on only whom nobody else still keeps off.
      const held =
        sent && u.offBy.includes("provider")
          ? "provider"
          : grouped && u.offBy.includes("groups")
            ? "groups"
            : undefined;
      return {
        id: u.id,
        name: u.name,
        role: u.role,
        createdAt: u.createdAt.toString(),
        active: u.active,
        ...(oidc && (there || sent) ? { provider: oidc.name } : {}),
        ...(sent ? { managed: true } : {}),
        ...(grouped
          ? there?.linked
            ? { roleFromGroups: "limits" as const, ...(there.groupRole ? { roleUpTo: there.groupRole } : {}) }
            : { roleFromGroups: "sets" as const }
          : {}),
        ...(held ? { activeFrom: held } : {}),
      };
    });
  const user = (id: number): RA<User> =>
    lift(getUser(db, id)).andThen((u) => (u ? okAsync(u) : errAsync(missing(`no user ${id}`))));
  const hashed = (password: string | undefined): RA<string | undefined> =>
    password === undefined ? okAsync(undefined) : attemptAsync("api", hashPassword(password));
  const apps = (id: number) => lift(listAppGrants(db, id)).map((all) => all.map(appView));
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
    getProvider: ({ caller }) =>
      me(caller)
        .andThen((id) => lift(getUser(db, id)))
        .andThen((u) => (u ? okAsync(u) : errAsync(missing("no such user"))))
        .andThen((u) =>
          lift(Result.combine([oidc ? identityOf(db, u.id, oidc.issuer) : ok(undefined), sentHere(u.id)])).map(
            ([there, sent]) => ({
              ...(oidc && signsInAt(oidc, caller.origin) ? { provider: oidc.name } : {}),
              ...(there ? { linked: there.name === null ? {} : { as: there.name } } : {}),
              password: u.passwordHash !== null,
              roleFromGroups: oidc !== undefined && (byMembership || rolesFromGroups(oidc)),
              managed: sent,
            }),
          ),
        ),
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
    // TVs signed in as this user.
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
    listUsers: () => lift(listUsers(db).andThen((all) => Result.combine(all.map(userView)))),
    createUser: ({ body: p }) =>
      attemptAsync("api", hashPassword(p.password))
        .andThen((passwordHash) => lift(createUser(db, { name: p.name, role: p.role, passwordHash })))
        .andThen(userView),
    updateUser: ({ params, body: p }) =>
      user(params.id)
        .andThen((u) =>
          userView(u).andThen(({ roleFromGroups, roleUpTo, activeFrom }) => {
            if (activeFrom && p.active)
              return err(invalid("the provider, or their groups there, keep them off", `active_from_${activeFrom}`));
            if (p.role === undefined || p.role === u.role) return ok(u);
            if (roleFromGroups === "sets")
              return err(invalid("this role follows the person's groups at the provider", "role_from_groups"));
            return roleUpTo && outranks(p.role, roleUpTo)
              ? err(
                  invalid(`the person's groups at the provider allow up to ${roleUpTo}`, "role_above_groups", {
                    role: roleUpTo,
                  }),
                )
              : ok(u);
          }),
        )
        .andThen((u) =>
          hashed(p.password).andThen((passwordHash) =>
            lift(
              updateUser(
                db,
                u.id,
                {
                  ...(p.name !== undefined && { name: p.name }),
                  // Unchanged, it is left out: hashing takes a while, and the groups may lower it meanwhile.
                  ...(p.role !== undefined && p.role !== u.role && { role: p.role }),
                  ...(passwordHash !== undefined && { passwordHash }),
                  // Off already for another reason, they stay off once that one goes.
                  ...(p.active === false && !u.offBy.includes("owner") && { turn: { off: "owner" } }),
                  ...(p.active && !u.active && { turn: { on: u.offBy } }),
                },
                oidc?.issuer,
              ),
            ).andThen((updated) => {
              if (updated.offBy.length !== u.offBy.length)
                log.info(updated.active ? "turned on" : "turned off", { person: updated.name, by: "owner" });
              // Whoever held the old password is signed out everywhere, this browser included.
              return passwordHash === undefined ? okAsync(updated) : lift(revokeUserAuth(db, u.id)).map(() => updated);
            }),
          ),
        )
        .andThen(userView),
    deleteUser: ({ params }) =>
      user(params.id)
        .andThen((u) => deleteUser(db, u.id, oidc?.issuer))
        .map((deleted) => ({ deleted })),
  };
};
