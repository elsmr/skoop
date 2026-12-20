// The server binary the app bundles for "On this computer", where Tauri
// expects an externalBin: binaries/skoop-<rust target triple>[.exe].
// SKOOP_SIDECAR=<path> takes a binary built elsewhere (the release's own).
import { $ } from "bun";

const triple = (await $`rustc -vV`.text()).match(/^host: (.+)$/m)?.[1] ?? "";
const exe = process.platform === "win32" ? ".exe" : "";
const out = `${import.meta.dir}/binaries/skoop-${triple}${exe}`;
const given = process.env.SKOOP_SIDECAR;
await (given
  ? $`mkdir -p ${import.meta.dir}/binaries && cp ${given} ${out}`
  : $`bun run --cwd ${import.meta.dir}/../.. build && mkdir -p ${import.meta.dir}/binaries && cp ${import.meta.dir}/../cli/dist/skoop${exe} ${out}`);
console.log(out);
