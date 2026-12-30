import type { Check } from "@skoop/contract";
import { byGroup, collectChecks as coreChecks, paths } from "@skoop/core";
import { type Command, type Ctx, EXIT, print } from "./main";
import type { Health } from "@skoop/contract";
import { health, lingerHint } from "./service";
import { c, mark, section } from "./style";
import type { RA } from "@skoop/std/result";

// Without a daemon nothing imports on its own; hooks without a daemon ping
// into the void.
const daemonRow = (ctx: Ctx, h: Health | undefined, linger: string | undefined): Check =>
  h
    ? {
        name: "daemon",
        ok: linger ? "warn" : true,
        detail: `pid ${h.pid} on ${ctx.config.daemon.listen}${h.lastPass ? `, last pass ${h.lastPass.reason} ${h.lastPass.at.slice(11, 19)}` : ""}${linger ? ` — ${linger}` : ""}`,
        group: "setup",
      }
    : {
        name: "daemon",
        ok: "warn",
        detail: `not running — imports wait for \`skoop daemon\`; register it: skoop daemon install`,
        group: "setup",
      };

// Core's checks plus how the daemon looks from outside; the daemon row sits
// ahead of the hooks it receives.
export const collectChecks = (ctx: Ctx): RA<Check[]> =>
  health(ctx)
    .andThen((h) => lingerHint().map((linger) => ({ h, linger })))
    .andThen(({ h, linger }) =>
      coreChecks({ config: ctx.config, db: ctx.db, daemonUp: h !== undefined, remote: true }).map((checks) => {
        const at = checks.findIndex((check) => check.name === "hooks");
        const row = daemonRow(ctx, h, linger);
        const file: Check = { name: "config", ok: true, detail: paths.configFile, group: "setup" };
        return byGroup([file, ...(at === -1 ? [...checks, row] : [...checks.slice(0, at), row, ...checks.slice(at)])]);
      }),
    );

const row = (check: Check) =>
  `${check.ok === "warn" ? mark.warn : check.ok ? mark.ok : mark.fail} ${c.bold(check.name.padEnd(14))}${c.dim(check.detail ?? "")}`;

const summary = (checks: Check[], all = true) => {
  const n = (pred: (ok: Check["ok"]) => boolean) => checks.filter((check) => pred(check.ok)).length;
  const warned = n((ok) => ok === "warn");
  const failed = n((ok) => ok === false);
  return [
    all || (!warned && !failed) ? c.green(`${n((ok) => ok === true)} ok`) : "",
    warned ? c.yellow(`${warned} warned`) : "",
    failed ? c.red(`${failed} failed`) : "",
  ]
    .filter(Boolean)
    .join(", ");
};

export const blockers = (checks: Check[]) => checks.filter((check) => check.required && check.ok === false);

// Prints and returns the exit code: failure if any check is not ok (warn counts as ok).
export const reportChecks = (checks: Check[], json: boolean): number => {
  const blocked = blockers(checks);
  print(json, checks, () =>
    [
      ...Object.entries(Object.groupBy(checks, (check) => check.group ?? "other")).map(([group, xs]) =>
        section(`${group} · ${summary(xs, false)}`, xs.map(row)).join("\n"),
      ),
      blocked.length
        ? `${summary(checks)}\n${c.red(`needed before skoop download works: ${blocked.map((check) => check.name).join(", ")}`)}`
        : summary(checks),
    ].join("\n\n"),
  );
  return checks.every((check) => check.ok) ? EXIT.ok : EXIT.failure;
};

export const doctor: Command = {
  name: "doctor",
  summary: "check config, disks and every configured integration",
  description:
    "Runs a live test against every configured client, player, metadata provider and indexer. Exit 1 if any check fails.",
  examples: ["skoop doctor", "skoop doctor --json"],
  run: (ctx) => collectChecks(ctx).map((checks) => reportChecks(checks, ctx.json)),
};
