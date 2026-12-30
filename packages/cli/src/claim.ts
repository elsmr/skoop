import { unlink } from "node:fs/promises";
import * as p from "@clack/prompts";
import { PASSWORD_MIN, USER_NAME, USER_NAME_MAX } from "@skoop/contract";
import {
  claimOwner,
  type Config,
  emit,
  formatSetupCode,
  hashPassword,
  hasOwner,
  identityOf,
  listUsers,
  log,
  paths,
  publicUrl,
  resetOwnerPassword,
} from "@skoop/core";
import { type Command, type Ctx, EXIT } from "./main";
import { isTty, password, text } from "./prompt";
import { c, mark } from "./style";
import { attemptAsync, err, errAsync, fail, ok, okAsync, type RA } from "@skoop/std/result";

export const claimUrl = (config: Config, code: string) => `${publicUrl(config)}/claim?token=${code}`;
// The daemon's logfmt record for an unowned install; `service logs` keys on it.
export const CLAIM_MSG = "no owner yet: run `skoop claim`, or open the url and enter the code";

// How to claim, for a terminal: the daemon prints it at start, `service
// logs` redraws it from the stored line, `claim` and `status` shorten it.
// `code` is the formatted ABCD-EFGH, `url` the full claim link.
export const claimBanner = (code: string, url: string) =>
  [
    "",
    `  ${c.yellow("!")} ${c.bold("No owner yet.")} Claim this Skoop:`,
    `      run   ${c.bold("skoop claim")}`,
    `      or    open ${url} and enter ${c.bold(code)}`,
    `            ${c.dim("(any address you reach the app at works: <address>/claim)")}`,
    "",
    "",
  ].join("\n");

// The code the daemon mirrored to disk; undefined when it is not running or
// the install already has an owner.
const setupCode = (): RA<string | undefined> =>
  attemptAsync("claim", Bun.file(paths.setupCode).text())
    .map((s) => s.trim() || undefined)
    .orElse(() => okAsync(undefined));

// For status output: one line on how to claim an install nobody owns yet.
export const claimHint = (ctx: Ctx): RA<string | undefined> =>
  hasOwner(ctx.db).unwrapOr(true)
    ? okAsync(undefined)
    : setupCode().map((code) =>
        [
          `${mark.warn} no owner yet — run ${c.bold("skoop claim")}`,
          code && `or open ${claimUrl(ctx.config, code)} (code ${c.bold(formatSetupCode(code))})`,
        ]
          .filter(Boolean)
          .join(" "),
      );

const validName = (v: string) =>
  v.length === 0
    ? "a name is needed"
    : v.length > USER_NAME_MAX
      ? `${USER_NAME_MAX} characters at most`
      : USER_NAME.test(v)
        ? undefined
        : "letters, digits, . _ - only";
const validPassword = (v: string) => (v.length < PASSWORD_MIN ? `${PASSWORD_MIN} characters or more` : undefined);

const askPassword = (what: string): RA<string> =>
  password(`${what} (${PASSWORD_MIN}+ characters)`, validPassword).andThen((pw) =>
    password("Once more", (v) => (v === pw ? undefined : "does not match")),
  );

const create = (ctx: Ctx, name: string, plain: string): RA<string> =>
  attemptAsync("claim", hashPassword(plain))
    .andThen((passwordHash) => claimOwner(ctx.db, { name, passwordHash }))
    .andThen((user) =>
      user === "claimed"
        ? err(fail("claim", "already claimed"))
        : user === "name-taken"
          ? err(fail("claim", `a user named ${name} already exists; choose another username`))
          : ok(user),
    )
    .andThen((user) =>
      // Best effort: the daemon, if running, also drops it on its next claim check.
      attemptAsync(
        "claim",
        unlink(paths.setupCode).catch(() => {}),
      ).map(() => user),
    )
    .map((user) => `${mark.ok} ${user.name} owns this Skoop — sign in at ${publicUrl(ctx.config)}`);

// Name and password at this terminal, then the owner row; resolves to the
// line to show. Init calls this inside its own frame.
export const askOwner = (ctx: Ctx, given?: string): RA<string> => {
  const name = given
    ? okAsync(given)
    : text("Owner name", { initialValue: process.env.USER ?? "", validate: validName });
  return name
    .andThen((n) => askPassword("Password").map((pw) => [n, pw] as const))
    .andThen(([n, pw]) => (validName(n) ? errAsync(fail("claim", `name: ${validName(n)}`)) : create(ctx, n, pw)));
};

const NEEDS_TERMINAL = "run this in a terminal";
// The CLI has no log of its own. The event stays in the database, and a running daemon
// writes it to its log at its next pass.
const reset = (ctx: Ctx, name: string, owners: string): RA<string> =>
  askPassword("New password")
    .andThen((pw) => attemptAsync("claim", hashPassword(pw)))
    .andThen((passwordHash) => resetOwnerPassword(ctx.db, name, passwordHash))
    .andThen((user) => (user ? ok(user) : err(notAnOwner(name, owners))))
    .andThen((user) => emit(ctx.db, "owner.password_reset", { name: user.name }).map(() => user))
    .map((user) => {
      log.info("owner password reset", { "user.name": user.name });
      const { oidc } = ctx.config.auth;
      const there = oidc && identityOf(ctx.db, user.id, oidc.issuer).unwrapOr(undefined);
      const line = `${mark.ok} ${user.name} has a new password and is signed out everywhere — sign in at ${publicUrl(ctx.config)}`;
      return there
        ? `${line}\n${mark.warn} The ${oidc.name} account${there.name ? ` "${there.name}"` : ""} still signs them in too. If that is not theirs, unlink it under Settings › General, and remove TVs and apps they do not know under Devices`
        : line;
    });
const notAnOwner = (name: string, owners: string) =>
  fail("claim", `${name} is not an owner, and only an owner gets a new password here; ${owners}`);

export const claim: Command = {
  name: "claim",
  summary: "create the owner of an install without one, or give an owner a new password",
  args: "[name]",
  description:
    "A new install has no owner. Anyone at this terminal already controls the data directory, so the owner is created here without a code; the setup code is shown too for claiming from a browser instead. With an owner already there, `skoop claim <owner>` sets a new password for them, signs them out everywhere and turns them on if they were turned off: the way back in after a lost password, or when the provider they sign in at is down. In Docker: docker exec -it <container> skoop claim.",
  examples: ["skoop claim", "skoop claim elias", "docker exec -it skoop skoop claim"],
  run: (ctx) =>
    listUsers(ctx.db).asyncAndThen((users) => {
      const [first, ...others] = users.filter((u) => u.role === "owner").map((u) => u.name);
      if (first !== undefined) {
        const owners = others.length ? `${[first, ...others].join(" and ")} are the owners` : `${first} is the owner`;
        const name = ctx.positionals[0];
        if (name === undefined)
          return errAsync(
            fail("claim", `already claimed: ${owners}. Locked out? skoop claim ${first} sets a new password`),
          );
        if (name !== first && !others.includes(name)) return errAsync(notAnOwner(name, owners));
        if (!isTty())
          return errAsync(fail("claim", `nothing changed; ${NEEDS_TERMINAL} to set a new password for ${name}`));
        p.intro(`skoop claim ${name}`);
        return reset(ctx, name, owners).map((line) => {
          p.outro(line);
          return EXIT.ok;
        });
      }
      return setupCode().andThen((code) => {
        p.intro("skoop claim");
        // The browser route needs a running daemon; without one only this terminal can claim.
        if (code)
          p.log.message(
            `From a browser: open ${c.bold(claimUrl(ctx.config, code))} and enter ${c.bold(formatSetupCode(code))}`,
          );
        if (!isTty()) {
          p.outro(code ? `or ${NEEDS_TERMINAL} to create the owner here` : `${NEEDS_TERMINAL} to create the owner`);
          return okAsync(EXIT.ok);
        }
        return askOwner(ctx, ctx.positionals[0]).map((line) => {
          p.outro(line);
          return EXIT.ok;
        });
      });
    }),
};
