import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

// One slot per worktree, kept in .dev/slot: its ports survive a restart and no
// other worktree has them. dev:stack and the Storybooks put their ports at
// base + 10 × slot.
export const ROOT = realpathSync(resolve(import.meta.dir, ".."));
// Outside a git checkout (the dev:docker image) there is one slot and the TV lock sits in .dev.
export const git = (...args: string[]) =>
  Bun.which("git")
    ? Bun.spawnSync(["git", "-C", ROOT, ...args])
        .stdout.toString()
        .trim()
    : "";

const slotIn = (dir: string) => {
  const file = join(dir, ".dev/slot");
  return existsSync(file) ? Number(readFileSync(file, "utf8")) : undefined;
};
const others = git("worktree", "list", "--porcelain")
  .split("\n")
  .flatMap((l) => (l.startsWith("worktree ") && existsSync(l.slice(9)) ? [realpathSync(l.slice(9))] : []))
  .filter((w) => w !== ROOT);
const taken = new Set(others.map(slotIn));
export const SLOT = slotIn(ROOT) ?? Array.from({ length: 100 }, (_, i) => i).find((i) => !taken.has(i)) ?? 0;
mkdirSync(join(ROOT, ".dev"), { recursive: true });
writeFileSync(join(ROOT, ".dev/slot"), `${SLOT}\n`);

export const STORYBOOK = { ui: 6006 + 10 * SLOT, web: 6007 + 10 * SLOT };
