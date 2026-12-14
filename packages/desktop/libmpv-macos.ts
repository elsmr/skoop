// The LGPL libmpv the macOS bundle ships: media-kit/libmpv-darwin-build's
// video-full flavour (mpv 0.36.0 -Dgpl=false, FFmpeg 6.0 --enable-version3),
// unpacked to libmpv-macos/ for tauri.macos.conf.json's frameworks and build.rs.
// "full" over "default" because default decodes no TrueHD, which remuxes carry.
import { $ } from "bun";

const url =
  "https://github.com/media-kit/libmpv-darwin-build/releases/download/v0.7.3/libmpv-libs_v0.7.3_macos-arm64-video-full.tar.gz";
const sha256 = "9bb168ec908b4801f4231f411e3278a0aea644a2b03ce375c880d2813ab7f949";
const dir = `${import.meta.dir}/libmpv-macos`;

if (!(await Bun.file(`${dir}/libmpv.dylib`).exists())) {
  const tarball = await (await fetch(url)).arrayBuffer();
  const got = new Bun.CryptoHasher("sha256").update(tarball).digest("hex");
  if (got !== sha256) {
    console.error(`libmpv: sha256 ${got}, expected ${sha256}`);
    process.exit(1);
  }
  await $`mkdir -p ${dir}`;
  await $`tar xz --strip-components 1 -C ${dir} < ${new Response(tarball)}`;
  // Install names are already @rpath/…, but the dylibs keep rpaths into
  // media-kit's /nix/store, which must not be searched on a user's machine.
  for (const lib of (await $`ls ${dir}`.text()).split("\n").filter((f) => f.endsWith(".dylib"))) {
    const rpaths = (await $`otool -l ${dir}/${lib}`.text()).matchAll(/path (\/nix\/store\/\S+)/g);
    for (const [, rpath] of rpaths) await $`install_name_tool -delete_rpath ${rpath} ${dir}/${lib}`;
  }
}
console.log(dir);
