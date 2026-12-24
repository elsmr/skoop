// `bun run build:rqbit [triple]`: the addon for this host, or for another Rust
// target the toolchain can link, at the path index.js requires for it.
import { copyFile } from "node:fs/promises";
import { join } from "node:path";

const TARGETS: Record<string, { triple: string; lib: string }> = {
  "darwin-arm64": { triple: "aarch64-apple-darwin", lib: "libskoop_rqbit.dylib" },
  "darwin-x64": { triple: "x86_64-apple-darwin", lib: "libskoop_rqbit.dylib" },
  "linux-x64-gnu": { triple: "x86_64-unknown-linux-gnu", lib: "libskoop_rqbit.so" },
  "linux-arm64-gnu": { triple: "aarch64-unknown-linux-gnu", lib: "libskoop_rqbit.so" },
  "win32-x64": { triple: "x86_64-pc-windows-msvc", lib: "skoop_rqbit.dll" },
};

const host = `${process.platform}-${process.arch}${process.platform === "linux" ? "-gnu" : ""}`;
const wanted = process.argv[2];
const entry = Object.entries(TARGETS).find(([name, t]) => (wanted ? t.triple === wanted : name === host));
if (!entry) {
  console.error(`no addon target for ${wanted ?? host}`);
  process.exit(1);
}
const [name, { triple, lib }] = entry;
const cross = wanted ? ["--target", triple] : [];
// cargo-xwin brings the MSVC SDK and linker args a non-Windows host lacks.
const xwin = triple.endsWith("windows-msvc") && process.platform !== "win32" ? ["xwin"] : [];
const cargo = Bun.spawnSync(["cargo", ...xwin, "build", "--release", ...cross], {
  cwd: import.meta.dir,
  // A static CRT: otherwise the addon needs VCRUNTIME140.dll, which a clean
  // Windows lacks, and Bun's own runtime does not bring.
  env: { ...process.env, CARGO_TARGET_X86_64_PC_WINDOWS_MSVC_RUSTFLAGS: "-Ctarget-feature=+crt-static" },
  stdio: ["inherit", "inherit", "inherit"],
});
if (cargo.exitCode !== 0) process.exit(cargo.exitCode ?? 1);
const out = join(import.meta.dir, "target", ...(wanted ? [triple] : []), "release", lib);
await copyFile(out, join(import.meta.dir, `rqbit.${name}.node`));
console.log(`packages/rqbit/rqbit.${name}.node`);
