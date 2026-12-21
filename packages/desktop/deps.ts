// FFmpeg's libraries, libmpv, ffmpeg and ffprobe, which the app bundles beside
// its server, put in binaries/ (lib/ in binaries/lib/): this target's archive
// from the release deps-<release> (deps.sh's output, built by
// .github/workflows/deps.yml), or, for a macOS or Linux target without a pinned
// archive, a local deps.sh build (for a Windows target, from another host:
// `deps.sh x86_64-w64-mingw32`, which needs mingw-w64 unless already built).
// `bun deps.ts [triple]`: this host's target, or another's.
// Also binaries/THIRD-PARTY-NOTICES.txt, which the app's Open Source Licences
// item opens: notices.txt, then the archive's SOURCES.md and every licence it carries.
import { $ } from "bun";
import { cpSync, rmSync } from "node:fs";

const dir = import.meta.dir;
const release = (await Bun.file(`${dir}/deps.sh`).text()).match(/^release=(\S+)$/m)?.[1] ?? "";
const RELEASE = `https://github.com/elsmr/skoop/releases/download/deps-${release}`;
// sha256 of deps-<release>-<rust target triple>.<tar.xz, or zip for Windows>.
const ARCHIVES: Record<string, string> = {};

const host = (await $`rustc -vV`.text()).match(/^host: (.+)$/m)?.[1] ?? "";
const triple = process.argv[2] ?? host;
const windows = triple.includes("windows");
// zip: what Windows opens without extra tools.
const name = `deps-${release}-${triple}.${windows ? "zip" : "tar.xz"}`;
const sha256 = ARCHIVES[triple];

const from = async (): Promise<string> => {
  if (!sha256) {
    if (process.platform === "win32" || (triple !== host && !windows)) {
      console.error(`deps: no archive pinned for ${triple}; run the deps workflow and pin ${name}`);
      process.exit(1);
    }
    return (await $`${dir}/deps.sh ${windows ? ["x86_64-w64-mingw32"] : []}`.text()).trim();
  }
  const res = await fetch(`${RELEASE}/${name}`);
  const body = await res.arrayBuffer();
  const got = new Bun.CryptoHasher("sha256").update(body).digest("hex");
  if (!res.ok || got !== sha256) {
    console.error(`deps: ${name}: HTTP ${res.status}, sha256 ${got}, expected ${sha256}`);
    process.exit(1);
  }
  const work = `${dir}/target/deps-${release}`;
  rmSync(work, { recursive: true, force: true });
  await Bun.write(`${work}/${name}`, body);
  await $`tar xf ${name}`.cwd(work);
  return work;
};

const deps = await from();
rmSync(`${dir}/binaries/lib`, { recursive: true, force: true });
cpSync(`${deps}/bin`, `${dir}/binaries`, { recursive: true });
if (!windows) cpSync(`${deps}/lib`, `${dir}/binaries/lib`, { recursive: true, verbatimSymlinks: true });
const licences = Array.from(new Bun.Glob("*").scanSync(`${deps}/licenses`)).toSorted();
const texts = await Promise.all(
  licences.map(async (f) => `\n\n==== ${f} ====\n\n${await Bun.file(`${deps}/licenses/${f}`).text()}`),
);
await Bun.write(
  `${dir}/binaries/THIRD-PARTY-NOTICES.txt`,
  [await Bun.file(`${dir}/notices.txt`).text(), await Bun.file(`${deps}/SOURCES.md`).text(), ...texts].join(""),
);
console.log(`${dir}/binaries`);
