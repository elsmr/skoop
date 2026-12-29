// `bun run check:affected` / `e2e:affected`: the part of `check` or `e2e` a change can reach.
// CI still runs both whole; this is the local loop.
import { existsSync } from "node:fs";
import { dirname } from "node:path";

type Step = { why: string; cmd: string[] };
type Pkg = { name: string; dir: string; deps: string[]; scripts: Record<string, string>; tsconfig: boolean };

// The package compiled into the binary, and the one it serves to browsers: what e2e/web.test.ts drives.
const BINARY = "skoop";
const WEB = "@skoop/web";
const FMT_DIRS = ["packages", "lint", "e2e", "bench"];
const ROOT_CONFIG = ["package.json", "bun.lock", "tsconfig.base.json"];

const [mode, baseArg] = Bun.argv.slice(2);
if (mode !== "check" && mode !== "e2e") {
  console.error("usage: bun scripts/affected.ts check|e2e [base]");
  process.exit(2);
}

const git = (...args: string[]) => {
  const r = Bun.spawnSync(["git", ...args], { stderr: "inherit" });
  if (r.exitCode !== 0) process.exit(r.exitCode);
  return r.stdout.toString().split("\n").filter(Boolean);
};

const base = baseArg ?? git("merge-base", "origin/main", "HEAD")[0] ?? "HEAD";
const changed = [
  ...new Set([...git("diff", "--name-only", base), ...git("ls-files", "--others", "--exclude-standard")]),
];

const strings = (x: unknown): Record<string, string> =>
  typeof x === "object" && x !== null
    ? Object.fromEntries(Object.entries(x).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : [])))
    : {};

const workspaces: string[] = (await Bun.file("package.json").json()).workspaces;
const pkgs: Pkg[] = await Promise.all(
  workspaces
    .flatMap((w) => [...new Bun.Glob(`${w}/package.json`).scanSync()])
    .map(async (file) => {
      const json: unknown = await Bun.file(file).json();
      const field = (k: string): unknown =>
        typeof json === "object" && json !== null ? Reflect.get(json, k) : undefined;
      const dir = dirname(file);
      return {
        name: String(field("name")),
        dir,
        deps: Object.keys({ ...strings(field("dependencies")), ...strings(field("devDependencies")) }),
        scripts: strings(field("scripts")),
        tsconfig: existsSync(`${dir}/tsconfig.json`),
      };
    }),
);
const names = new Set(pkgs.map((p) => p.name));
const byName = new Map(pkgs.map((p) => [p.name, p]));
const depsOf = (name: string) => (byName.get(name)?.deps ?? []).filter((d) => names.has(d));
// The binary embeds the web app's build output, never its types: a web change has nothing to typecheck there.
const dependentsOf = (name: string) =>
  pkgs.filter((p) => p.deps.includes(name) && !(p.name === BINARY && name === WEB)).map((p) => p.name);
const closure = (start: string[], next: (n: string) => string[]) => {
  const seen = new Set<string>();
  const visit = (n: string) => {
    if (seen.has(n)) return;
    seen.add(n);
    next(n).forEach(visit);
  };
  start.forEach(visit);
  return seen;
};

const isDoc = (f: string) => f.endsWith(".md");
const ownerOf = (f: string) => pkgs.find((p) => f.startsWith(`${p.dir}/`))?.name;
const source = changed.filter((f) => !isDoc(f));
const rootConfigChanged = source.some((f) => ROOT_CONFIG.includes(f));
const changedPkgs = rootConfigChanged
  ? [...names]
  : [
      ...new Set(
        source.flatMap((f) => {
          const owner = ownerOf(f);
          return owner === undefined ? [] : [owner];
        }),
      ),
    ];
const affected = closure(changedPkgs, dependentsOf);
const existing = changed.filter((f) => existsSync(f));
const tvChanged = changed.some((f) => f.startsWith("packages/tv/") && !isDoc(f));

const checkSteps = (): Step[] => {
  const lintable = existing.filter((f) => /\.(?:[cm]?[jt]sx?)$/.test(f));
  const lintsAll = source.some((f) => f === ".oxlintrc.json" || f.startsWith("lint/"));
  // src/paraglide is generated and gitignored; lint and tests read it as it was last compiled.
  const messages: Step[] =
    affected.has(WEB) || lintsAll
      ? [
          {
            why: "web's messages compile before lint reads them",
            cmd: ["bun", "run", "--cwd", "packages/web", "i18n.ts"],
          },
        ]
      : [];
  const lint: Step[] = lintsAll
    ? [{ why: "lint config changed", cmd: ["bunx", "oxlint"] }]
    : lintable.length > 0
      ? [{ why: `${lintable.length} changed file(s)`, cmd: ["bunx", "oxlint", ...lintable] }]
      : [];
  const formattable = existing.filter((f) => FMT_DIRS.some((d) => f.startsWith(`${d}/`)));
  const fmt: Step[] = changed.includes(".oxfmtrc.json")
    ? [{ why: "format config changed", cmd: ["bunx", "oxfmt", "--check", ...FMT_DIRS] }]
    : formattable.length > 0
      ? [
          {
            why: `${formattable.length} changed file(s)`,
            cmd: ["bunx", "oxfmt", "--check", "--no-error-on-unmatched-pattern", ...formattable],
          },
        ]
      : [];
  const styled = existing.filter((f) => /^packages\/(?:web|ui)\/src\/.+\.(?:tsx?|css)$/.test(f));
  const tokens: Step[] = changed.some((f) => f === "scripts/tokens-check.ts" || f.startsWith("packages/ui/tokens/"))
    ? [{ why: "tokens or their guard changed", cmd: ["bun", "run", "tokens:check"] }]
    : styled.length > 0
      ? [{ why: `${styled.length} changed file(s)`, cmd: ["bun", "run", "tokens:check", ...styled] }]
      : [];
  const types: Step[] = pkgs
    .filter((p) => affected.has(p.name) && (p.scripts.typecheck !== undefined || p.tsconfig))
    // Dependencies first, so a break is reported where it is, not in everything downstream.
    .toSorted((a, b) => closure([a.name], depsOf).size - closure([b.name], depsOf).size)
    .map((p) => ({
      why: changedPkgs.includes(p.name) ? `${p.name} changed` : `${p.name} depends on what changed`,
      cmd: p.scripts.typecheck ? ["bun", "run", "--cwd", p.dir, "typecheck"] : ["bunx", "tsc", "--noEmit", "-p", p.dir],
    }));
  const tested = [...affected].some((n) => byName.get(n)?.dir.startsWith("packages/"));
  const tests: Step[] = tested
    ? [{ why: "unit tests that import what changed", cmd: ["bun", "test", `--changed=${base}`, "packages"] }]
    : [];
  // A test reading a file with Bun.file (a generated one checked for freshness) is invisible to --changed;
  // a change to anything but a module runs its package's tests whole.
  const untraced = [
    ...new Set(
      source.flatMap((f) => {
        const dir = byName.get(ownerOf(f) ?? "")?.dir;
        return dir?.startsWith("packages/") && !/\.(?:[cm]?[jt]sx?|json)$/.test(f) ? [dir] : [];
      }),
    ),
  ];
  // `bun test` fails on a package that has none.
  const hasTests = (dir: string) =>
    [...new Bun.Glob("**/*.{test,spec}.{ts,tsx}").scanSync(dir)].some((f) => !f.includes("node_modules/"));
  const whole: Step[] = untraced.filter(hasTests).map((dir) => ({
    why: `a file no import reaches changed in ${dir}`,
    cmd: ["bun", "test", `./${dir}/`],
  }));
  // config.test.ts compares schema/ to what the code generates; a hand edit there is outside its import graph.
  const schema: Step[] = changed.some((f) => f.startsWith("schema/"))
    ? [{ why: "schema/ changed", cmd: ["bun", "test", "packages/core/src/config.test.ts"] }]
    : [];
  return [...messages, ...lint, ...fmt, ...tokens, ...types, ...tests, ...whole, ...schema];
};

const e2eSteps = (): Step[] => {
  // What reaches the binary other than through the web app runs every e2e file.
  const server = closure([BINARY], (n) => depsOf(n).filter((d) => d !== WEB));
  const served = closure([BINARY], depsOf);
  const files = source.flatMap((f): string[] => {
    if (f.startsWith("e2e/")) return f.endsWith(".test.ts") ? [f] : f === "e2e/dev.ts" ? [] : ["all"];
    if (ROOT_CONFIG.includes(f)) return ["all"];
    const owner = ownerOf(f);
    if (owner === undefined || /\.test\.tsx?$/.test(f)) return [];
    return server.has(owner) ? ["all"] : served.has(owner) ? ["e2e/web.test.ts", "e2e/oidc.test.ts"] : [];
  });
  const run: Step[] = files.includes("all")
    ? [{ why: "the change reaches the daemon or CLI", cmd: ["bun", "run", "e2e"] }]
    : files.length > 0
      ? [{ why: "the change maps to these files", cmd: ["bun", "run", "e2e", ...new Set(files)] }]
      : [];
  const own: Step[] = pkgs
    .filter((p) => affected.has(p.name) && p.scripts["test:affected"] !== undefined)
    .map((p) => ({ why: `${p.name} has its own`, cmd: ["bun", "run", "--cwd", p.dir, "test:affected", base] }));
  return [...run, ...own];
};

const steps = mode === "check" ? checkSteps() : e2eSteps();
if (tvChanged) console.log("packages/tv changed: run `cd packages/tv && ./gradlew ktfmtCheck lintDebug` yourself");
if (steps.length === 0) {
  console.log(`nothing affected: ${changed.length} changed file(s) since ${base.slice(0, 12)}`);
  process.exit(0);
}
for (const step of steps) {
  console.log(`\n▸ ${step.cmd.slice(0, 6).join(" ")}${step.cmd.length > 6 ? " …" : ""}  (${step.why})`);
  const t0 = performance.now();
  const code = await Bun.spawn(step.cmd, { stdio: ["inherit", "inherit", "inherit"] }).exited;
  console.log(`  ${code === 0 ? "ok" : `failed (${code})`} in ${((performance.now() - t0) / 1000).toFixed(1)} s`);
  if (code !== 0) process.exit(code);
}
