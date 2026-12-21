import { join } from "node:path";
import { ROOT, STORYBOOK } from "./slot";

// `bun scripts/storybook.ts [web]`: both Storybooks on this worktree's ports
// (ui's sidebar shows web's organisms as a ref), or web's alone.
const only = Bun.argv[2] === "web";
const run = (pkg: "ui" | "web") =>
  Bun.spawn(["bun", "--bun", "storybook", "dev", "--no-open", "-p", String(STORYBOOK[pkg])], {
    cwd: join(ROOT, "packages", pkg),
    stdout: "ignore",
    stderr: "inherit",
  });
// Web's stories import the compiled messages.
Bun.spawnSync(["bun", "i18n.ts"], { cwd: join(ROOT, "packages/web"), stdout: "inherit", stderr: "inherit" });
const web = run("web");
// ui's Storybook checks its ref once, at start, so web has to be answering by then.
const answers = () =>
  fetch(`http://localhost:${STORYBOOK.web}/index.json`).then(
    (r) => r.ok,
    () => false,
  );
const up = async (tries = 120): Promise<boolean> => {
  if (await answers()) return true;
  if (tries === 0) return false;
  await Bun.sleep(500);
  return up(tries - 1);
};
if (!only && !(await up())) console.error("web Storybook did not answer; ui starts without its organisms");
const kids = only ? [web] : [web, run("ui")];
console.log(
  [
    only ? "" : `  storybook (ui + organisms):  http://localhost:${STORYBOOK.ui}`,
    `  storybook (web organisms):   http://localhost:${STORYBOOK.web}`,
  ]
    .filter(Boolean)
    .join("\n"),
);
process.on("SIGINT", () => kids.forEach((k) => k.kill()));
await Promise.all(kids.map((k) => k.exited));
