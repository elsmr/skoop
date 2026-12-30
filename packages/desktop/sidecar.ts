// The server binary the app bundles for "On this computer", where Tauri
// expects an externalBin: binaries/skoop-<rust target triple>[.exe].
// `bun sidecar.ts [triple]`: this host's, or another target's, cross-compiled
// by Bun with that target's rqbit addon (`bun run build:rqbit <triple>`).
// The Windows installer from macOS (NSIS only; MSI needs WiX on Windows), with
// cargo-xwin, Homebrew's llvm, lld and nsis on PATH:
//   bun sidecar.ts x86_64-pc-windows-msvc && bun deps.ts x86_64-pc-windows-msvc &&
//   bunx @tauri-apps/cli@2 build --runner cargo-xwin --target x86_64-pc-windows-msvc --bundles nsis --config tauri.bundle.conf.json
// SKOOP_SIDECAR=<path> takes a binary built elsewhere (the release's own).
import { $ } from "bun";

const BUN_TARGETS: Record<string, string> = {
  "aarch64-apple-darwin": "bun-darwin-arm64",
  "x86_64-apple-darwin": "bun-darwin-x64",
  "x86_64-unknown-linux-gnu": "bun-linux-x64",
  "aarch64-unknown-linux-gnu": "bun-linux-arm64",
  "x86_64-pc-windows-msvc": "bun-windows-x64",
};

const host = (await $`rustc -vV`.text()).match(/^host: (.+)$/m)?.[1] ?? "";
const triple = process.argv[2] ?? host;
const target = BUN_TARGETS[triple];
if (!target) {
  console.error(`sidecar: no Bun target for ${triple}`);
  process.exit(1);
}
const exe = triple.includes("windows") ? ".exe" : "";
const dir = import.meta.dir;
const out = `${dir}/binaries/skoop-${triple}${exe}`;
const cli = `${dir}/../cli`;
const given = process.env.SKOOP_SIDECAR;
await $`mkdir -p ${dir}/binaries`;
await (given
  ? $`cp ${given} ${out}`
  : triple === host
    ? $`bun run --cwd ${dir}/../.. build && cp ${cli}/dist/skoop${exe} ${out}`
    : $`bun run --cwd ${dir}/../.. build:web && bun build --compile --minify --target=${target} src/main.ts --outfile ${out}`.cwd(
        cli,
      ));
// One built elsewhere has it already.
if (exe && !given) await $`bun windows-version.ts ${out}`.cwd(cli);
console.log(out);
