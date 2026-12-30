#!/usr/bin/env sh
# Every release artifact, from a source checkout, on any host Bun runs on:
#   packaging/release.sh [version]  →  packages/cli/dist/release/{skoop-<os>-<arch>.tar.gz, skoop-windows-x64.zip, SHA256SUMS, skoop.rb}
# The workflow runs exactly this; a local run produces the same files.
# SKOOP_BASE_URL is where the formula fetches from; the default is the GitHub
# release server-v<version>, `file://…/dist/release` tests it offline.
# With SKOOP_CODESIGN_P12 and _PASSWORD set, the macOS and Windows binaries are signed (codesign.ts).
# One host cross-compiles all five targets, embedding each one's rqbit addon:
# packages/rqbit/rqbit.<os>-<arch>[-gnu].node must exist for every target
# (`bun run build:rqbit <rust triple>`; the workflow builds each on its own
# runner), and `bun build` fails on the first that does not.
set -eu
cd "$(dirname "$0")/.."

version="${1:-}"
if [ -n "$version" ]; then
  bun -e 'const p="packages/cli/package.json",j=await Bun.file(p).json();j.version=process.argv[1];await Bun.write(p,JSON.stringify(j,null,2)+"\n")' "$version"
else
  version=$(bun -e 'console.log((await Bun.file("packages/cli/package.json").json()).version)')
fi

bun run --cwd packages/web build
out=packages/cli/dist/release
rm -rf "$out" && mkdir -p "$out"
for t in linux-x64 linux-arm64 darwin-x64 darwin-arm64; do
  (cd packages/cli && bun build --compile --minify --target="bun-$t" src/main.ts --outfile "dist/release/$t/skoop")
  case $t in darwin-*) bun packaging/codesign.ts "$out/$t/skoop" ;; esac
  COPYFILE_DISABLE=1 tar --no-xattrs -C "$out/$t" -czf "$out/skoop-$t.tar.gz" skoop
  rm -r "$out/$t"
done
# Windows (experimental) gets a zip, which Explorer opens; the formula never lists it.
(cd packages/cli && bun build --compile --minify --target=bun-windows-x64 src/main.ts --outfile dist/release/windows-x64/skoop.exe &&
  bun windows-version.ts dist/release/windows-x64/skoop.exe)
bun packaging/codesign.ts "$out/windows-x64/skoop.exe"
(cd "$out/windows-x64" && zip -q -X ../skoop-windows-x64.zip skoop.exe)
rm -r "$out/windows-x64"
(cd "$out" && shasum -a 256 skoop-*.tar.gz skoop-windows-x64.zip > SHA256SUMS && cat SHA256SUMS)

sha() { awk -v f="skoop-$1.tar.gz" '$2 == f { print $1 }' "$out/SHA256SUMS"; }
sed -e "s|@VERSION@|$version|" \
  -e "s|@BASE_URL@|${SKOOP_BASE_URL:-https://github.com/elsmr/skoop/releases/download/server-v$version}|" \
  -e "s|@SHA_darwin_arm64@|$(sha darwin-arm64)|" -e "s|@SHA_darwin_x64@|$(sha darwin-x64)|" \
  -e "s|@SHA_linux_arm64@|$(sha linux-arm64)|" -e "s|@SHA_linux_x64@|$(sha linux-x64)|" \
  packaging/skoop.rb.in > "$out/skoop.rb"
echo "$out/skoop.rb"
