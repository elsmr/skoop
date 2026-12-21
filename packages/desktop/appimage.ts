// The AppImage, built apart from the .deb. linuxdeploy sets an RPATH in every
// ELF in the AppImage's usr/bin, which breaks the bun-compiled server (bun finds
// its embedded code by file offset; patched, it segfaults and linuxdeploy's own
// ldd on it fails). So Tauri bundles a stub in its place, and the real binary
// goes in afterwards, repacked with the runtime the AppImage already has.
// deps.ts's ffmpeg and ffprobe go in beside it. linuxdeploy already put the
// libraries libmpv links in usr/lib (found through LD_LIBRARY_PATH), with the
// RUNPATH they need to find each other; only libavdevice, which only ffmpeg
// uses, goes in after it. The .deb depends on the distro's.
import { $ } from "bun";

if (process.platform !== "linux") process.exit(0);

const TOOL = "https://github.com/AppImage/appimagetool/releases/download/1.9.1/appimagetool";
const SHA256: Record<string, string> = {
  x86_64: "ed4ce84f0d9caff66f50bcca6ff6f35aae54ce8135408b3fa33abfc3cb384eb0",
  aarch64: "f0837e7448a0c1e4e650a93bb3e85802546e60654ef287576f46c71c126a9158",
};
const dir = import.meta.dir;
const arch = (await $`uname -m`.text()).trim();
const triple = (await $`rustc -vV`.text()).match(/^host: (.+)$/m)?.[1] ?? "";
const target = process.env.CARGO_TARGET_DIR ?? `${dir}/target`;
const bundle = `${target}/release/bundle/appimage`;

await $`mkdir -p ${dir}/binaries/stub && printf '#!/bin/sh\n' > ${dir}/binaries/stub/skoop-${triple}`;
await $`rm -rf ${bundle}`;
await $`bunx @tauri-apps/cli@2 build --config tauri.bundle.conf.json --config ${'{"bundle":{"externalBin":["binaries/stub/skoop"]}}'} --bundles appimage`
  .cwd(dir)
  .env({ ...process.env, LD_LIBRARY_PATH: `${dir}/binaries/lib` });

const tool = `${target}/appimagetool-1.9.1-${arch}.AppImage`;
if (!(await Bun.file(tool).exists())) await $`curl -fsSL -o ${tool} ${TOOL}-${arch}.AppImage && chmod +x ${tool}`;
await $`echo ${`${SHA256[arch]}  ${tool}`} | sha256sum -c -`;

for (const appimage of new Bun.Glob(`${bundle}/*.AppImage`).scanSync()) {
  const work = (await $`mktemp -d`.text()).trim();
  const offset = (await $`${appimage} --appimage-offset`.text()).trim();
  await $`head -c ${offset} ${appimage} > runtime && ${appimage} --appimage-extract > /dev/null`.cwd(work);
  await $`install -m 755 ${dir}/binaries/skoop-${triple} squashfs-root/usr/bin/skoop`.cwd(work);
  await $`install -m 755 ${dir}/binaries/ffmpeg ${dir}/binaries/ffprobe squashfs-root/usr/bin/`.cwd(work);
  for (const lib of new Bun.Glob("*.so.*").scanSync(`${dir}/binaries/lib`)) {
    if (!(await Bun.file(`${work}/squashfs-root/usr/lib/${lib}`).exists()))
      await $`install -m 644 ${dir}/binaries/lib/${lib} squashfs-root/usr/lib/`.cwd(work);
  }
  await $`install -D -m 644 ${dir}/binaries/THIRD-PARTY-NOTICES.txt squashfs-root/usr/lib/Skoop/THIRD-PARTY-NOTICES.txt`.cwd(
    work,
  );
  await $`${tool} --runtime-file runtime squashfs-root ${appimage}`
    .cwd(work)
    .env({ ...process.env, ARCH: arch, APPIMAGE_EXTRACT_AND_RUN: "1" });
  await $`rm -rf ${work}`;
  console.log(appimage);
}
