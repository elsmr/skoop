#!/bin/sh
# curl -fsSL https://raw.githubusercontent.com/elsmr/skoop/main/packaging/install.sh | sh
#   SKOOP_VERSION=x.y.z      a specific release (default: latest)
#   SKOOP_BASE_URL=…         where the tarball and SHA256SUMS are (default: the GitHub release; file:// works)
#   SKOOP_INSTALL_DIR=…      default ~/.local/bin, no privileges needed
set -eu

os=$(uname -s | tr '[:upper:]' '[:lower:]')
case "$os" in linux | darwin) ;; *) echo "unsupported OS: $os (linux and macOS only)" >&2 && exit 1 ;; esac
case "$(uname -m)" in
  x86_64 | amd64) arch=x64 ;;
  aarch64 | arm64) arch=arm64 ;;
  *) echo "unsupported architecture: $(uname -m)" >&2 && exit 1 ;;
esac

if [ -z "${SKOOP_BASE_URL:-}" ]; then
  if [ -n "${SKOOP_VERSION:-}" ]; then base="https://github.com/elsmr/skoop/releases/download/v$SKOOP_VERSION"
  else base="https://github.com/elsmr/skoop/releases/latest/download"; fi
else base="$SKOOP_BASE_URL"; fi
dir="${SKOOP_INSTALL_DIR:-$HOME/.local/bin}"
file="skoop-$os-$arch.tar.gz"

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
echo "fetching $base/$file"
curl -fsSL -o "$tmp/$file" "$base/$file"
curl -fsSL -o "$tmp/SHA256SUMS" "$base/SHA256SUMS"
# The checksum file covers every platform; verify only the one we fetched.
if command -v sha256sum >/dev/null; then sum="sha256sum"; else sum="shasum -a 256"; fi
(cd "$tmp" && grep " $file\$" SHA256SUMS | $sum -c -) >/dev/null
tar -xzf "$tmp/$file" -C "$tmp"

mkdir -p "$dir"
install -m 755 "$tmp/skoop" "$dir/skoop"
echo "installed skoop $("$dir/skoop" --version) to $dir/skoop"

case ":$PATH:" in *":$dir:"*) ;; *) echo "note: $dir is not on your PATH" ;; esac
command -v ffmpeg >/dev/null || echo "note: ffmpeg not found; streaming, trickplay and embedded subtitles need it (apt install ffmpeg / brew install ffmpeg)"
echo "next: skoop init"
