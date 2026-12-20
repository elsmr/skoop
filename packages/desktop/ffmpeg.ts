// The LGPL ffmpeg and ffprobe the app bundles beside its server, put in
// binaries/: this target's archive from the release deps-ffmpeg-<version>
// (ffmpeg.sh's output, built by .github/workflows/deps-ffmpeg.yml), or, for a
// macOS or Linux target without a pinned archive, a local ffmpeg.sh build.
// Also binaries/THIRD-PARTY-NOTICES.txt, which the app's Open Source Licences
// item opens: notices.txt, then ffmpeg's sources and the licence texts its
// archive carries.
import { $ } from "bun";

const VERSION = "9.1";
const RELEASE = `https://github.com/elsmr/skoop/releases/download/deps-ffmpeg-${VERSION}`;
// sha256 of ffmpeg-<version>-<rust target triple>.<tar.xz, or zip for Windows>.
const ARCHIVES: Record<string, string> = {};

const dir = import.meta.dir;
const triple = (await $`rustc -vV`.text()).match(/^host: (.+)$/m)?.[1] ?? "";
const windows = process.platform === "win32";
const exe = windows ? ".exe" : "";
// zip: what Windows opens without extra tools.
const name = `ffmpeg-${VERSION}-${triple}.${windows ? "zip" : "tar.xz"}`;
const sha256 = ARCHIVES[triple];

const from = async (): Promise<string> => {
  if (!sha256) {
    if (windows) {
      console.error(`ffmpeg: no archive pinned for ${triple}; run deps-ffmpeg and pin ${name}`);
      process.exit(1);
    }
    return (await $`${dir}/ffmpeg.sh`.text()).trim();
  }
  const res = await fetch(`${RELEASE}/${name}`);
  const body = await res.arrayBuffer();
  const got = new Bun.CryptoHasher("sha256").update(body).digest("hex");
  if (!res.ok || got !== sha256) {
    console.error(`ffmpeg: ${name}: HTTP ${res.status}, sha256 ${got}, expected ${sha256}`);
    process.exit(1);
  }
  const work = `${dir}/target/ffmpeg-${VERSION}`;
  await $`rm -rf ${work} && mkdir -p ${work}`;
  await Bun.write(`${work}/${name}`, body);
  await $`tar xf ${name}`.cwd(work);
  return work;
};

const bin = await from();
await $`mkdir -p ${dir}/binaries && cp ${bin}/ffmpeg${exe} ${bin}/ffprobe${exe} ${dir}/binaries/`;
const licences = Array.from(new Bun.Glob("*").scanSync(`${bin}/licenses`)).toSorted();
const texts = await Promise.all(
  licences.map(async (f) => `\n\n==== ${f} ====\n\n${await Bun.file(`${bin}/licenses/${f}`).text()}`),
);
await Bun.write(
  `${dir}/binaries/THIRD-PARTY-NOTICES.txt`,
  [await Bun.file(`${dir}/notices.txt`).text(), await Bun.file(`${bin}/SOURCES.md`).text(), ...texts].join(""),
);
console.log(`${dir}/binaries/ffmpeg${exe}`);
