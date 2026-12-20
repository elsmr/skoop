// The LGPL ffmpeg and ffprobe the app bundles beside its server, put in
// binaries/: this target's archive from the release deps-ffmpeg-<version>
// (ffmpeg.sh's output, built by .github/workflows/deps-ffmpeg.yml; on Windows
// BtbN's LGPL build, mirrored there because BtbN prunes its dated releases),
// or, for a target without a pinned archive, a local ffmpeg.sh build.
import { $ } from "bun";

const VERSION = "9.1";
const RELEASE = `https://github.com/elsmr/skoop/releases/download/deps-ffmpeg-${VERSION}`;
// By rust target triple. Archives of ffmpeg.sh are ffmpeg-<version>-<triple>.tar.xz.
const ARCHIVES: Record<string, { name: string; sha256: string }> = {
  "x86_64-pc-windows-msvc": {
    name: "ffmpeg-n9.1-55-g7b14643730-win64-lgpl-9.1.zip",
    sha256: "73d47bd4e22331c0512db0c772e449aec9c623d70dbc94fe8fc4981cabe5204c",
  },
};

const dir = import.meta.dir;
const triple = (await $`rustc -vV`.text()).match(/^host: (.+)$/m)?.[1] ?? "";
const exe = process.platform === "win32" ? ".exe" : "";
const archive = ARCHIVES[triple];

const from = async (): Promise<string> => {
  if (!archive) {
    if (process.platform === "win32") {
      console.error(`ffmpeg: no archive pinned for ${triple}`);
      process.exit(1);
    }
    return (await $`${dir}/ffmpeg.sh`.text()).trim();
  }
  const res = await fetch(`${RELEASE}/${archive.name}`);
  const body = await res.arrayBuffer();
  const got = new Bun.CryptoHasher("sha256").update(body).digest("hex");
  if (!res.ok || got !== archive.sha256) {
    console.error(`ffmpeg: ${archive.name}: HTTP ${res.status}, sha256 ${got}, expected ${archive.sha256}`);
    process.exit(1);
  }
  const work = `${dir}/target/ffmpeg-${VERSION}`;
  await $`rm -rf ${work} && mkdir -p ${work}`;
  await Bun.write(`${work}/${archive.name}`, body);
  await $`tar xf ${archive.name}`.cwd(work);
  // BtbN's zip holds <name>/bin/ffmpeg.exe; ffmpeg.sh's archive the binaries at its root.
  return archive.name.endsWith(".zip") ? `${work}/${archive.name.slice(0, -4)}/bin` : work;
};

const bin = await from();
await $`mkdir -p ${dir}/binaries && cp ${bin}/ffmpeg${exe} ${bin}/ffprobe${exe} ${dir}/binaries/`;
console.log(`${dir}/binaries/ffmpeg${exe}`);
