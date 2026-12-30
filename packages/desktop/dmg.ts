// With the signing key: signs the .app and packs the .dmg again around it. Tauri
// packs it straight after its own ad hoc signing, with nothing to hook in between,
// but leaves the script it does that with next to the .dmg.
import { $ } from "bun";

if (process.platform !== "darwin" || !process.env.SKOOP_CODESIGN_P12) process.exit(0);

const dir = import.meta.dir;
const bundle = `${process.env.CARGO_TARGET_DIR ?? `${dir}/target`}/release/bundle`;
const codesign = `${dir}/../../packaging/codesign.ts`;

await $`bun ${codesign} ${bundle}/macos/Skoop.app`;
for (const dmg of new Bun.Glob(`${bundle}/dmg/*.dmg`).scanSync()) {
  // --skip-jenkins: without it Finder lays out the window, which macOS asks permission for.
  await $`rm ${dmg} && ${bundle}/dmg/bundle_dmg.sh --volname Skoop --volicon ${bundle}/dmg/icon.icns --app-drop-link 480 170 --skip-jenkins ${dmg} Skoop.app`.cwd(
    `${bundle}/macos`,
  );
  await $`bun ${codesign} ${dmg}`;
}
