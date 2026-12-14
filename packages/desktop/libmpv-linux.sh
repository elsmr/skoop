#!/bin/sh
# Builds the LGPL libmpv the AppImage ships (the distro's libmpv and FFmpeg are
# GPL builds), into libmpv/<hash of this file>/, and prints its lib directory.
# A build with the same versions and flags is reused, so CI can cache libmpv/
# on the hash of this file.
#
#   lib=$(./libmpv-linux.sh) && LIBRARY_PATH=$lib LD_LIBRARY_PATH=$lib bun run bundle
#
# LIBRARY_PATH links the app against it and LD_LIBRARY_PATH makes linuxdeploy
# copy it into the AppImage. The binary only names libmpv.so.2, so the .deb
# gets the distro's libmpv2 through its Depends.
#
# Needs: build-essential nasm git python3 pkg-config meson (>= 1.3; pip on
# Ubuntu 22.04) ninja-build libass-dev libgnutls28-dev libpulse-dev libasound2-dev
# libluajit-5.1-dev
set -eu

dir=$(cd "$(dirname "$0")" && pwd)
prefix="$dir/libmpv/$(sha256sum "$0" | cut -c1-12)"
if [ -e "$prefix/lib/libmpv.so.2" ]; then
  echo "$prefix/lib"
  exit 0
fi
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
# Build output goes to stderr; stdout is only the lib directory.
exec 3>&1 1>&2

fetch() { # url sha256
  curl -fsSL -o src.tar "$1"
  echo "$2  src.tar" | sha256sum -c -
  mkdir src && tar xf src.tar -C src --strip-components=1 && rm src.tar
}
export PKG_CONFIG_PATH="$prefix/lib/pkgconfig"
jobs=$(nproc)

# FFmpeg 9 needs dav1d >= 1.0, newer than Ubuntu 22.04's. BSD-2-Clause.
fetch https://downloads.videolan.org/pub/videolan/dav1d/1.5.5/dav1d-1.5.5.tar.xz \
  ca96b1d0ba3f01f55de7231d775892b64994ba061aaeeaaa4f662a390b3abf9e
meson setup src/build src --prefix="$prefix" --libdir=lib --buildtype=release \
  -Denable_tools=false -Denable_tests=false
ninja -C src/build install
rm -rf src

# LGPL 2.1+: no --enable-gpl, --enable-version3 or --enable-nonfree. Autodetect
# is off so the result does not depend on what the build host has installed.
fetch https://ffmpeg.org/releases/ffmpeg-9.0.3.tar.xz \
  ca9648b3add91f598ae8fecdddc18d8e58adc210efff22fd14a3ed39664aa7da
(cd src && ./configure --prefix="$prefix" --enable-shared --disable-static \
  --disable-programs --disable-doc --disable-avdevice --disable-autodetect \
  --enable-pthreads --enable-zlib --enable-iconv --enable-gnutls --enable-libdav1d)
grep -q 'FFMPEG_LICENSE "LGPL version 2.1 or later"' src/config.h
make -C src -j"$jobs" install
rm -rf src

# LGPL 2.1+. Release tarballs lack the git submodules its build needs.
git clone -q --depth 1 --branch v7.387.0 https://code.videolan.org/videolan/libplacebo.git src
[ "$(git -C src rev-parse HEAD)" = 275f7dea27924cdd34ab2e6c20e448b6bc4fab65 ]
git -C src submodule -q update --init --depth 1 3rdparty/glad 3rdparty/jinja 3rdparty/markupsafe 3rdparty/fast_float
meson setup src/build src --prefix="$prefix" --libdir=lib --buildtype=release \
  -Dauto_features=disabled -Dopengl=enabled -Dgl-proc-addr=enabled -Ddovi=enabled \
  -Ddemos=false -Dtests=false
ninja -C src/build install
rm -rf src

# -Dgpl=false makes it LGPL 2.1+. Only what the render API needs, plus audio
# out; no hwdec (mpv's VA-API interop needs a newer libdrm than Ubuntu 22.04's).
# Lua (LuaJIT, MIT) because without it mpv has no `osc` option, which the app sets.
fetch https://github.com/mpv-player/mpv/archive/refs/tags/v0.42.0.tar.gz \
  bcfebbfa2b65a6d88dc97ea18117831072373e38b5785a2afb874ed4df5070dd
meson setup src/build src --prefix="$prefix" --libdir=lib --buildtype=release \
  -Dauto_features=disabled -Dgpl=false -Dlibmpv=true -Dcplayer=false -Dbuild-date=false \
  -Dlua=luajit -Dgl=enabled -Dplain-gl=enabled -Diconv=enabled -Dzlib=enabled \
  -Dvector=enabled -Dpulse=enabled -Dalsa=enabled
ninja -C src/build install
rm -rf src

echo "$prefix/lib" >&3
