#!/bin/sh
# Builds the LGPL ffmpeg and ffprobe the app ships, into
# ffmpeg/<hash of this file>[-<target>]/, and prints the directory to archive:
# the two binaries, every licence, this script and the sources it built from.
# The release's `deps-ffmpeg-<version>` archives are this directory, from CI
# (.github/workflows/deps-ffmpeg.yml); ffmpeg.ts falls back to running it.
#
#   ./ffmpeg.sh                       # for this macOS or Linux machine
#   ./ffmpeg.sh x86_64-w64-mingw32    # for Windows, from Linux with mingw-w64
#
# Static against the libraries it builds; only the OS's own stay dynamic
# (libSystem, libc++, libiconv and frameworks; glibc and libstdc++; Windows
# system DLLs). The external libraries are what the server asks ffmpeg for
# beyond its own codecs: libwebp and libaom for image variants (core
# adapters/images.ts), chromaprint for intro detection (enrichers/skips.ts),
# dav1d to decode AV1 for trickplay, VideoToolbox (macOS) and NVDEC (Linux,
# Windows) for hwaccel, and D3D11VA/DXVA2 on Windows. NVDEC loads the driver at
# run time; VA-API and QSV would link libva, which is not on every system, so
# Linux has no Intel/AMD hwaccel.
#
# Needs: a C/C++ toolchain, cmake, meson, ninja, pkg-config, curl; nasm for
# x86_64; clang on Linux (NVDEC's CUDA filters are built with it); mingw-w64
# for Windows.
set -eu

ver=9.1
cross=${1:-}
dir=$(cd "$(dirname "$0")" && pwd)
sha256() { if command -v sha256sum > /dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
out="$dir/ffmpeg/$(sha256 "$0" | cut -c1-12)${cross:+-$cross}"
dist="$out/dist"
case $cross in
  "") os=$(uname -s) cpu=$(uname -m) exe= ;;
  x86_64-w64-mingw32) os=Windows cpu=x86_64 exe=.exe ;;
  *) echo "ffmpeg.sh: cannot build for $cross" >&2 && exit 1 ;;
esac
if [ -x "$dist/ffprobe$exe" ]; then
  echo "$dist"
  exit 0
fi
rm -rf "$out"
deps="$out/deps"
mkdir -p "$dist/licenses"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
# Build output goes to stderr; stdout is only the dist directory.
exec 3>&1 1>&2

fetch() { # name licence url sha256 licence-file...
  name=$1 licence=$2 url=$3 sum=$4
  shift 4
  curl -fsSL -o src.tar "$url"
  echo "$sum  src.tar" | sha256 -c -
  mkdir src && tar xf src.tar -C src --strip-components=1 && rm src.tar
  echo "- $name, $licence: $url (sha256 $sum)" >> "$dist/SOURCES.md"
  for f in "$@"; do cp "src/$f" "$dist/licenses/$name-$(basename "$f")"; done
}
cmake_install() { # cmake options...
  cmake -S src -B src/out -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$deps" \
    -DCMAKE_INSTALL_LIBDIR=lib -DBUILD_SHARED_LIBS=OFF ${cross:+-DCMAKE_TOOLCHAIN_FILE=$work/cross.cmake} "$@"
  cmake --build src/out -j"$jobs"
  cmake --install src/out
  rm -rf src
}

# Only what this script installed; never a library from the build host.
export PKG_CONFIG_LIBDIR="$deps/lib/pkgconfig"
nvdec="--enable-ffnvcodec --enable-nvdec --enable-cuda-llvm"
cflags=
case $os in
  Darwin)
    jobs=$(sysctl -n hw.ncpu)
    export MACOSX_DEPLOYMENT_TARGET=11.0
    libs="-lc++ -liconv"
    platform="--enable-pthreads --enable-iconv --enable-videotoolbox"
    ;;
  Windows)
    jobs=$(nproc)
    # -static takes libstdc++, libgcc and winpthread in too. mingw has no iconv.
    libs="-static -lstdc++"
    # chromaprint.h declares its functions dllimport unless told they are static.
    cflags=-DCHROMAPRINT_NODLL
    # pkg-config, not configure's default of $cross-pkg-config: PKG_CONFIG_LIBDIR
    # already confines it to what this script built.
    platform="--target-os=mingw32 --arch=x86_64 --cross-prefix=$cross- --pkg-config=pkg-config
      --enable-w32threads --enable-d3d11va --enable-dxva2 $nvdec"
    printf '%s\n' "set(CMAKE_SYSTEM_NAME Windows)" "set(CMAKE_SYSTEM_PROCESSOR x86_64)" \
      "set(CMAKE_C_COMPILER $cross-gcc)" "set(CMAKE_CXX_COMPILER $cross-g++)" \
      "set(CMAKE_RC_COMPILER $cross-windres)" > "$work/cross.cmake"
    printf '%s\n' "[binaries]" "c = '$cross-gcc'" "cpp = '$cross-g++'" "ar = '$cross-ar'" \
      "strip = '$cross-strip'" "windres = '$cross-windres'" "[host_machine]" "system = 'windows'" \
      "cpu_family = 'x86_64'" "cpu = 'x86_64'" "endian = 'little'" > "$work/cross.txt"
    ;;
  *)
    jobs=$(nproc)
    libs="-lstdc++ -lm"
    platform="--enable-pthreads --enable-iconv $nvdec"
    ;;
esac
case $cpu in
  x86_64) aom_asm=-DENABLE_NASM=ON ;;
  *) aom_asm= ;;
esac

printf '%s\n' "ffmpeg and ffprobe $ver, LGPL-2.1-or-later, built by packages/desktop/ffmpeg.sh" \
  "(https://github.com/elsmr/skoop; a copy is in each deps-ffmpeg release archive) from:" "" > "$dist/SOURCES.md"
cp "$dir/ffmpeg.sh" "$dist/"

fetch zlib Zlib https://github.com/madler/zlib/releases/download/v1.4/zlib-1.4.tar.xz \
  4f11c512053d7bab8d9e9b89bde3575add3e4c50a383b42ef6cb837035fc5a7c LICENSE
(cd src && CHOST=$cross ./configure --prefix="$deps" --static && make -j"$jobs" install)
rm -rf src

fetch dav1d BSD-2-Clause https://downloads.videolan.org/pub/videolan/dav1d/1.5.5/dav1d-1.5.5.tar.xz \
  ca96b1d0ba3f01f55de7231d775892b64994ba061aaeeaaa4f662a390b3abf9e COPYING
meson setup src/out src --prefix="$deps" --libdir=lib --buildtype=release --default-library=static \
  -Denable_tools=false -Denable_tests=false ${cross:+--cross-file=$work/cross.txt}
ninja -C src/out install
rm -rf src

fetch libwebp BSD-3-Clause https://storage.googleapis.com/downloads.webmproject.org/releases/webp/libwebp-1.6.0.tar.gz \
  e4ab7009bf0629fd11982d4c2aa83964cf244cffba7347ecd39019a9e38c4564 COPYING PATENTS
cmake_install -DWEBP_BUILD_ANIM_UTILS=OFF -DWEBP_BUILD_CWEBP=OFF -DWEBP_BUILD_DWEBP=OFF \
  -DWEBP_BUILD_GIF2WEBP=OFF -DWEBP_BUILD_IMG2WEBP=OFF -DWEBP_BUILD_VWEBP=OFF \
  -DWEBP_BUILD_WEBPINFO=OFF -DWEBP_BUILD_WEBPMUX=OFF -DWEBP_BUILD_EXTRAS=OFF

# Encoder only: dav1d decodes.
fetch libaom BSD-2-Clause https://storage.googleapis.com/aom-releases/libaom-3.15.3.tar.gz \
  12c01dc731ed7b5a999e28120b45bf58a002ba3435a4ba2cfbc1e084a27c9c04 LICENSE PATENTS
cmake_install -DENABLE_DOCS=OFF -DENABLE_EXAMPLES=OFF -DENABLE_TESTS=OFF -DENABLE_TOOLS=OFF \
  -DCONFIG_AV1_DECODER=0 $aom_asm

# kissfft, bundled with it, so it needs no FFT library (fftw3 would be GPL).
fetch chromaprint "LGPL-2.1-or-later (kissfft: BSD-3-Clause)" https://github.com/acoustid/chromaprint/releases/download/v1.6.2/chromaprint-1.6.2.tar.gz \
  d54ada62c16b2db396d3251ec54fc7a58909c163131a1cfcf7fa6407dbc14360 LICENSE.md src/3rdparty/kissfft/COPYING
cmake_install -DFFT_LIB=kissfft -DBUILD_TOOLS=OFF -DBUILD_TESTS=OFF

if [ "$os" != Darwin ]; then
  # Headers only, MIT, the notice at the top of each; the driver is loaded at
  # run time. 12.1 needs driver 530+.
  fetch nv-codec-headers MIT https://github.com/FFmpeg/nv-codec-headers/archive/refs/tags/n12.1.14.0.tar.gz \
    2fefaa227d2a3b4170797796425a59d1dd2ed5fd231db9b4244468ba327acd0b include/ffnvcodec/dynlink_loader.h
  make -C src PREFIX="$deps" install
  rm -rf src
fi

# LGPL 2.1+: no --enable-gpl, --enable-version3 or --enable-nonfree. Autodetect
# is off so the result does not depend on what the build host has installed.
# chromaprint is C++ and uses libm, and its pkg-config file says neither. Without
# autodetect, configure takes iconv to be libc's; macOS's is in libiconv.
# LGPLv3 and the GPLv3 it builds on are for the notices: the macOS libmpv's
# FFmpeg is --enable-version3 (libmpv-macos.ts).
fetch ffmpeg LGPL-2.1-or-later "https://ffmpeg.org/releases/ffmpeg-$ver.tar.xz" \
  1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433 \
  COPYING.LGPLv2.1 COPYING.LGPLv3 COPYING.GPLv3 LICENSE.md
# shellcheck disable=SC2086 # $platform is a list of flags
(cd src && ./configure --prefix="$deps" --pkg-config-flags=--static \
  --extra-cflags="-I$deps/include $cflags" --extra-ldflags="-L$deps/lib" --extra-libs="$libs" \
  --disable-autodetect --disable-doc --disable-ffplay --disable-debug --enable-zlib \
  --enable-libdav1d --enable-libwebp --enable-libaom --disable-decoder=libaom_av1 --enable-chromaprint \
  $platform)
grep -q 'FFMPEG_LICENSE "LGPL version 2.1 or later"' src/config.h
make -C src -j"$jobs"
[ -n "$cross" ] || src/ffmpeg -hide_banner -L | grep -q 'GNU Lesser General Public'
cp "src/ffmpeg$exe" "src/ffprobe$exe" "$dist/"
rm -rf src "$deps"

echo "$dist" >&3
