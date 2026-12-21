#!/bin/sh
# Builds the media libraries and programs the app ships, into
# deps/<hash of this file>-<os>-<cpu>/, and prints the directory to archive:
#
#   bin/       ffmpeg and ffprobe; on Windows also the DLLs, which the loader
#              finds beside the exe
#   lib/       macOS and Linux: FFmpeg's libraries and libmpv
#   licenses/  the licences of every source built, listed in SOURCES.md
#   deps.sh    this script, copied last: a directory without it is unfinished
#
# FFmpeg is built once, as shared LGPL libraries: the server's ffmpeg and
# ffprobe and the player's libmpv link the same ones. Everything else is static
# inside the library that uses it. The release's `deps-<release>` archives are
# this directory, from CI (.github/workflows/deps.yml); deps.ts falls back to
# running it.
#
#   ./deps.sh                       # for this macOS or Linux machine
#   ./deps.sh x86_64-w64-mingw32    # for Windows, from Linux with mingw-w64
#
# What ffmpeg needs beyond its own codecs is what the server asks of it:
# libwebp and libaom for image variants (core adapters/images.ts), chromaprint
# for intro detection (enrichers/skips.ts), dav1d to decode AV1 for trickplay,
# VideoToolbox (macOS) and NVDEC (Linux, Windows) for hwaccel, and D3D11VA/DXVA2
# on Windows. NVDEC loads the driver at run time; VA-API and QSV would link
# libva, which is not on every system, so Linux has no Intel/AMD hwaccel.
# TLS, for a player on a server behind https, is the OS's where it has one
# (Secure Transport, SChannel) and OpenSSL on Linux; all three keep FFmpeg
# LGPL 2.1 (mbedTLS would make it LGPL 3).
#
# libmpv has only what the app's video surfaces use (src/video_*.rs): the
# OpenGL render API with VideoToolbox on macOS, the same without hwdec on
# Linux, and its own d3d11 window with D3D11VA on Windows; libass for
# subtitles, with the OS's fonts (Core Text, fontconfig, DirectWrite).
#
# Needs: a C/C++ toolchain, cmake, meson, ninja, pkg-config, curl, git,
# python3; nasm for x86_64; clang on Linux (NVDEC's CUDA filters are built with
# it), plus libfontconfig-dev, libpulse-dev and libasound2-dev, which libmpv
# links from the system; mingw-w64 for Windows.
set -eu

release=1
cross=${1:-}
dir=$(cd "$(dirname "$0")" && pwd)
sha256() { if command -v sha256sum > /dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }
case $cross in
  "") os=$(uname -s) cpu=$(uname -m) ;;
  x86_64-w64-mingw32) os=Windows cpu=x86_64 ;;
  *) echo "deps.sh: cannot build for $cross" >&2 && exit 1 ;;
esac
out="$dir/deps/$(sha256 "$0" | cut -c1-12)-$os-$cpu"
cache="$dir/deps/cache"
dist="$out/dist"
if [ -e "$dist/deps.sh" ]; then
  echo "$dist"
  exit 0
fi
rm -rf "$out"
deps="$out/deps"
mkdir -p "$dist/bin" "$dist/licenses" "$cache"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"
# Build output goes to stderr; stdout is only the dist directory.
exec 3>&1 1>&2

get() { # url sha256 dir: a pinned tarball, unpacked; downloads are kept in deps/cache
  [ -s "$cache/$2" ] || { curl -fsSL -o "$cache/$2.part" "$1" && mv "$cache/$2.part" "$cache/$2"; }
  echo "$2  $cache/$2" | sha256 -c - > /dev/null
  mkdir -p "$3" && tar xf "$cache/$2" -C "$3" --strip-components=1
}
note() { # name version licence url sha256 licence-file...: listed in SOURCES.md, its licences copied from src/
  echo "- $1 $2, $3: $4${5:+ (sha256 $5)}" >> "$dist/SOURCES.md"
  name=$1
  shift 5
  for f in "$@"; do cp "src/$f" "$dist/licenses/$name-$(echo "$f" | tr / -)"; done
}
fetch() { # name version licence url sha256 licence-file...: into src/
  get "$4" "$5" src
  note "$@"
}
meson_install() { # meson options...: static unless $library says otherwise
  meson setup src/out src --prefix="$deps" --libdir=lib --buildtype=release --default-library="$library" \
    ${cross:+--cross-file=$work/cross.txt} "$@"
  ninja -C src/out -j"$jobs" install
  rm -rf src
}
cmake_install() { # cmake options...
  cmake -S src -B src/out -G Ninja -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$deps" \
    -DCMAKE_INSTALL_LIBDIR=lib -DBUILD_SHARED_LIBS=OFF -DCMAKE_POSITION_INDEPENDENT_CODE=ON \
    ${cross:+-DCMAKE_TOOLCHAIN_FILE=$work/cross.cmake} "$@"
  cmake --build src/out -j"$jobs"
  cmake --install src/out
  rm -rf src
}

# Only what this script installed; never a library from the build host, except
# on Linux the few libmpv takes from the system (syspc, for those steps only).
syspc=$(pkg-config --variable pc_path pkg-config)
export PKG_CONFIG_LIBDIR="$deps/lib/pkgconfig"
jobs=$(getconf _NPROCESSORS_ONLN)
library=static
nvdec="--enable-ffnvcodec --enable-nvdec --enable-cuda-llvm"
cflags=
case $os in
  Darwin)
    export MACOSX_DEPLOYMENT_TARGET=11.0
    libs="-lc++ -liconv"
    # The app has the libraries in Contents/Frameworks, the archive in lib/.
    platform="--enable-pthreads --enable-iconv --enable-videotoolbox --enable-securetransport
      --install-name-dir=@rpath"
    exeflags="-Wl,-rpath,@executable_path/../Frameworks -Wl,-rpath,@executable_path/../lib"
    fonts=-Dcoretext=enabled
    # VideoToolbox's GL interop needs gl-cocoa, which needs cocoa, which needs Swift.
    mpv="-Dcocoa=enabled -Dswift-build=enabled -Dgl-cocoa=enabled -Dvideotoolbox-gl=enabled
      -Dcoreaudio=enabled -Diconv=enabled"
    ;;
  Windows)
    # -static takes libstdc++, libgcc and winpthread into each DLL and exe.
    # mingw has no iconv. The -posix compilers have C++ threads, which glslang needs.
    export LDFLAGS=-static
    libs="-static -lstdc++"
    # chromaprint.h declares its functions dllimport unless told they are static.
    cflags=-DCHROMAPRINT_NODLL
    # pkg-config, not configure's default of $cross-pkg-config: PKG_CONFIG_LIBDIR
    # already confines it to what this script built.
    platform="--target-os=mingw32 --arch=x86_64 --cross-prefix=$cross- --cc=$cross-gcc-posix
      --cxx=$cross-g++-posix --pkg-config=pkg-config --enable-w32threads --enable-d3d11va
      --enable-dxva2 --enable-schannel $nvdec"
    exeflags=
    fonts=-Ddirectwrite=enabled
    # gl is the one feature mpv enables by default; Windows draws with d3d11.
    mpv="-Dgl=disabled -Dd3d11=enabled -Dshaderc=enabled -Dspirv-cross=enabled -Dd3d-hwaccel=enabled
      -Dwasapi=enabled -Dwin32-threads=enabled"
    printf '%s\n' "set(CMAKE_SYSTEM_NAME Windows)" "set(CMAKE_SYSTEM_PROCESSOR x86_64)" \
      "set(CMAKE_C_COMPILER $cross-gcc-posix)" "set(CMAKE_CXX_COMPILER $cross-g++-posix)" \
      "set(CMAKE_RC_COMPILER $cross-windres)" "set(CMAKE_FIND_ROOT_PATH $deps)" > "$work/cross.cmake"
    printf '%s\n' "[binaries]" "c = '$cross-gcc-posix'" "cpp = '$cross-g++-posix'" "ar = '$cross-ar'" \
      "strip = '$cross-strip'" "windres = '$cross-windres'" "dlltool = '$cross-dlltool'" \
      "pkg-config = 'pkg-config'" "nasm = 'nasm'" \
      "[host_machine]" "system = 'windows'" "cpu_family = 'x86_64'" "cpu = 'x86_64'" "endian = 'little'" \
      > "$work/cross.txt"
    ;;
  *)
    libs="-lstdc++ -lm"
    platform="--enable-pthreads --enable-iconv --enable-openssl $nvdec"
    # configure's eval, make and the shell each take a level of escaping.
    # shellcheck disable=SC2016 # $ORIGIN is for the dynamic loader
    exeflags='-Wl,-rpath,\\\$\$ORIGIN/../lib'
    fonts=-Dfontconfig=enabled
    mpv="-Dgl=enabled -Dplain-gl=enabled -Dpulse=enabled -Dalsa=enabled -Diconv=enabled"
    ;;
esac
case $cpu in
  x86_64) aom_asm=-DENABLE_NASM=ON ;;
  *) aom_asm= ;;
esac

printf '%s\n' "Built by packages/desktop/deps.sh (https://github.com/elsmr/skoop; a copy is in" \
  "each deps-$release release archive) from:" "" > "$dist/SOURCES.md"

fetch zlib 1.4 Zlib https://github.com/madler/zlib/releases/download/v1.4/zlib-1.4.tar.xz \
  4f11c512053d7bab8d9e9b89bde3575add3e4c50a383b42ef6cb837035fc5a7c LICENSE
(cd src && CHOST=$cross CFLAGS="-O2 -fPIC" ./configure --prefix="$deps" --static && make -j"$jobs" install)
rm -rf src

fetch dav1d 1.5.5 BSD-2-Clause https://downloads.videolan.org/pub/videolan/dav1d/1.5.5/dav1d-1.5.5.tar.xz \
  ca96b1d0ba3f01f55de7231d775892b64994ba061aaeeaaa4f662a390b3abf9e COPYING
meson_install -Denable_tools=false -Denable_tests=false

fetch libwebp 1.6.0 BSD-3-Clause https://storage.googleapis.com/downloads.webmproject.org/releases/webp/libwebp-1.6.0.tar.gz \
  e4ab7009bf0629fd11982d4c2aa83964cf244cffba7347ecd39019a9e38c4564 COPYING PATENTS
cmake_install -DWEBP_BUILD_ANIM_UTILS=OFF -DWEBP_BUILD_CWEBP=OFF -DWEBP_BUILD_DWEBP=OFF \
  -DWEBP_BUILD_GIF2WEBP=OFF -DWEBP_BUILD_IMG2WEBP=OFF -DWEBP_BUILD_VWEBP=OFF \
  -DWEBP_BUILD_WEBPINFO=OFF -DWEBP_BUILD_WEBPMUX=OFF -DWEBP_BUILD_EXTRAS=OFF

# Encoder only: dav1d decodes.
fetch libaom 3.15.3 BSD-2-Clause https://storage.googleapis.com/aom-releases/libaom-3.15.3.tar.gz \
  12c01dc731ed7b5a999e28120b45bf58a002ba3435a4ba2cfbc1e084a27c9c04 LICENSE PATENTS
cmake_install -DENABLE_DOCS=OFF -DENABLE_EXAMPLES=OFF -DENABLE_TESTS=OFF -DENABLE_TOOLS=OFF \
  -DCONFIG_AV1_DECODER=0 -DCONFIG_PIC=1 $aom_asm

# kissfft, bundled with it, so it needs no FFT library (fftw3 would be GPL).
fetch chromaprint 1.6.2 "LGPL-2.1-or-later (kissfft: BSD-3-Clause)" https://github.com/acoustid/chromaprint/releases/download/v1.6.2/chromaprint-1.6.2.tar.gz \
  d54ada62c16b2db396d3251ec54fc7a58909c163131a1cfcf7fa6407dbc14360 LICENSE.md src/3rdparty/kissfft/COPYING
cmake_install -DFFT_LIB=kissfft -DBUILD_TOOLS=OFF -DBUILD_TESTS=OFF

if [ "$os" != Darwin ]; then
  # Headers only, MIT, the notice at the top of each; the driver is loaded at
  # run time. 12.1 needs driver 530+.
  fetch nv-codec-headers 12.1.14.0 MIT https://github.com/FFmpeg/nv-codec-headers/archive/refs/tags/n12.1.14.0.tar.gz \
    2fefaa227d2a3b4170797796425a59d1dd2ed5fd231db9b4244468ba327acd0b include/ffnvcodec/dynlink_loader.h
  make -C src PREFIX="$deps" install
  rm -rf src
fi

if [ "$os" = Linux ]; then
  # Certificates are not verified (FFmpeg's tls_verify defaults to off), so
  # where OpenSSL looks for them does not matter.
  fetch openssl 3.5.10 Apache-2.0 https://github.com/openssl/openssl/releases/download/openssl-3.5.10/openssl-3.5.10.tar.gz \
    809c73022dfbda5dc7c6c6908cb838d59cbbace61c02f4e6b5cbf0b3c456ca03 LICENSE.txt
  (cd src && ./config --prefix="$deps" --libdir=lib no-shared no-module no-tests no-docs no-apps &&
    make -j"$jobs" && make install_sw)
  rm -rf src
fi

# LGPL 2.1+: no --enable-gpl, --enable-version3 or --enable-nonfree. Autodetect
# is off so the result does not depend on what the build host has installed.
# chromaprint is C++ and uses libm, and its pkg-config file says neither. Without
# autodetect, configure takes iconv to be libc's; macOS's is in libiconv.
fetch ffmpeg 9.1 LGPL-2.1-or-later https://ffmpeg.org/releases/ffmpeg-9.1.tar.xz \
  1a4d394ae63d190a526cd052eb4415c156b5c5e2df37efab41a7de0b8fde2433 COPYING.LGPLv2.1 LICENSE.md
# shellcheck disable=SC2086 # $platform is a list of flags
(cd src && ./configure --prefix="$deps" --enable-shared --disable-static --pkg-config-flags=--static \
  --extra-cflags="-I$deps/include $cflags" --extra-ldflags="-L$deps/lib" --extra-libs="$libs" \
  --extra-ldexeflags="$exeflags" --disable-autodetect --disable-doc --disable-ffplay --disable-debug \
  --enable-zlib --enable-libdav1d --enable-libwebp --enable-libaom --disable-decoder=libaom_av1 \
  --enable-chromaprint $platform)
grep -q 'FFMPEG_LICENSE "LGPL version 2.1 or later"' src/config.h
make -C src -j"$jobs" install
rm -rf src

# The fonts libass finds through the OS (Core Text, DirectWrite, fontconfig);
# FreeType only reads them.
fetch freetype 2.15.0 "FTL (FreeType License)" https://download.savannah.gnu.org/releases/freetype/freetype-2.15.0.tar.xz \
  93cd47eb719c325107f2d3cf087d06299e944c3b48a40b55537302304dea1dd5 LICENSE.TXT docs/FTL.TXT
# Its optional libraries are combos, which --auto-features does not reach.
meson_install --auto-features=disabled -Dtests=disabled -Dharfbuzz=disabled -Dzlib=none -Dmmap=enabled \
  -Dpng=disabled -Dbzip2=disabled -Dbrotli=disabled
fetch fribidi 1.0.18 LGPL-2.1-or-later https://github.com/fribidi/fribidi/releases/download/v1.0.18/fribidi-1.0.18.tar.xz \
  1de5e8073d035388b71d0b2d452b1da1f8caeea8a7702997b401fe1b6250727f COPYING
meson_install -Ddocs=false -Dtests=false -Dbin=false
fetch harfbuzz 15.2.0 MIT-style https://github.com/harfbuzz/harfbuzz/releases/download/15.2.0/harfbuzz-15.2.0.tar.xz \
  e2ec49090744383cdbe7df808c1cedaafba06a97be8dc4211fe546ba585f12cb COPYING
meson_install --auto-features=disabled -Dtests=disabled -Dutilities=disabled -Draster=disabled \
  -Dvector=disabled -Dgpu=disabled -Dsubset=disabled
fetch libass 0.17.5 ISC https://github.com/libass/libass/releases/download/0.17.5/libass-0.17.5.tar.xz \
  2dca25c0e0c837ddf00b52011b3f82cac1e4ddd3ad018227806b0c2288864acc COPYING
[ "$os" = Linux ] && export PKG_CONFIG_LIBDIR="$deps/lib/pkgconfig:$syspc"
meson_install --auto-features=disabled -Dasm=enabled $fonts
export PKG_CONFIG_LIBDIR="$deps/lib/pkgconfig"

if [ "$os" = Windows ]; then
  # The GLSL compiler and SPIR-V translator for mpv's d3d11 VO and libplacebo's
  # d3d11 backend, as DLLs, since both link them. shaderc's third_party/ at the
  # revisions its DEPS file names.
  fetch SPIRV-Cross vulkan-sdk-1.4.370.0 Apache-2.0 https://github.com/KhronosGroup/SPIRV-Cross/archive/refs/tags/vulkan-sdk-1.4.370.0.tar.gz \
    b18cbcbc564ba21853e2d77956de949157cf70cf50928a7f97a5287e70494093 LICENSE
  cmake_install -DBUILD_SHARED_LIBS=ON -DSPIRV_CROSS_SHARED=ON -DSPIRV_CROSS_STATIC=OFF -DSPIRV_CROSS_CLI=OFF \
    -DSPIRV_CROSS_ENABLE_TESTS=OFF
  fetch glslang d1af4663be4a "BSD-3-Clause and others (see its licence)" https://github.com/KhronosGroup/glslang/archive/d1af4663be4afac702c852479b233a93272165b9.tar.gz \
    74806a9792383a064bff66be49fa205aaef241a13b4fb517ccb3a41b0a089413 LICENSE.txt
  mv src glslang
  fetch SPIRV-Tools bae21b0eccf2 Apache-2.0 https://github.com/KhronosGroup/SPIRV-Tools/archive/bae21b0eccf2959ae63addd37723403a30eb1070.tar.gz \
    a8dc95612d2d8f75b3b5a71030043f3bfb72e5038c446d6ca49a997b50482521 LICENSE
  mv src spirv-tools
  fetch SPIRV-Headers fb1379425b16 MIT-style https://github.com/KhronosGroup/SPIRV-Headers/archive/fb1379425b16e58dcbdda7be0f8604a7f5cdce78.tar.gz \
    392a1bdee677e72186fa1bebca50231bc66a3c266ea3288a8aec5f2ff61e0074 LICENSE
  mv src spirv-headers
  fetch shaderc 2026.5 Apache-2.0 https://github.com/google/shaderc/archive/refs/tags/v2026.5.tar.gz \
    3fc77a44b18ab866009575675fb0cfd0c2953677d78d78e99b787f898c8b0d4b LICENSE
  mv glslang spirv-tools spirv-headers src/third_party/
  cmake_install -DSHADERC_SKIP_TESTS=ON -DSHADERC_SKIP_EXAMPLES=ON -DSHADERC_SKIP_COPYRIGHT_CHECK=ON \
    -DSPIRV_SKIP_EXECUTABLES=ON -DSPIRV_SKIP_TESTS=ON -DENABLE_GLSLANG_BINARIES=OFF -DSPIRV_WERROR=OFF
  placebo="-Dd3d11=enabled -Dshaderc=enabled"
  # The mingw-w64 runtime and winpthreads, linked into each binary; the copyright
  # file of the toolchain's package, which carries their licences.
  cp /usr/share/doc/mingw-w64-x86-64-dev/copyright "$dist/licenses/mingw-w64-copyright"
  echo "- mingw-w64 runtime and winpthreads (Ubuntu's mingw-w64-x86-64-dev), ZPL-2.1 and MIT-style: https://www.mingw-w64.org" \
    >> "$dist/SOURCES.md"
else
  placebo="-Dopengl=enabled -Dgl-proc-addr=enabled"
fi

# Release tarballs lack the git submodules its build needs. glad, fast_float and
# the Vulkan headers (for its Vulkan stubs) are compiled in; jinja and
# markupsafe only generate code.
git clone -q --depth 1 --branch v7.387.0 https://code.videolan.org/videolan/libplacebo.git src
[ "$(git -C src rev-parse HEAD)" = 275f7dea27924cdd34ab2e6c20e448b6bc4fab65 ]
git -C src submodule -q update --init --depth 1 3rdparty/glad 3rdparty/jinja 3rdparty/markupsafe \
  3rdparty/fast_float 3rdparty/Vulkan-Headers
note libplacebo 7.387.0 "LGPL-2.1-or-later (glad: MIT; fast_float: MIT; Vulkan-Headers: Apache-2.0 or MIT)" \
  "https://code.videolan.org/videolan/libplacebo (tag v7.387.0, commit 275f7dea2792)" "" \
  LICENSE 3rdparty/glad/LICENSE 3rdparty/fast_float/LICENSE-MIT 3rdparty/Vulkan-Headers/LICENSE.md
# shellcheck disable=SC2086 # $placebo is a list of flags
meson_install --auto-features=disabled -Ddovi=enabled -Ddemos=false -Dtests=false $placebo

# -Dgpl=false makes it LGPL 2.1+. No Lua: the app sets no option that needs it.
fetch mpv 0.42.0 LGPL-2.1-or-later https://github.com/mpv-player/mpv/archive/refs/tags/v0.42.0.tar.gz \
  bcfebbfa2b65a6d88dc97ea18117831072373e38b5785a2afb874ed4df5070dd LICENSE.LGPL Copyright
# mpv f32e7ef1e8, after 0.42.0: without Vulkan, its Swift code does not build.
sed 's/layer as? MetalLayer/layer as? CAMetalLayer/' src/video/out/mac/view.swift > view.swift
mv view.swift src/video/out/mac/view.swift
[ "$os" = Linux ] && export PKG_CONFIG_LIBDIR="$deps/lib/pkgconfig:$syspc"
# libplacebo's C++ (from_chars, to_chars) needs libstdc++, which its .pc does
# not say, and mpv links with the C driver; inside the link group either way.
[ "$os" = Windows ] && export LDFLAGS="-static -lstdc++"
library=shared
# shellcheck disable=SC2086 # $mpv is a list of flags
meson_install --auto-features=disabled -Dgpl=false -Dlibmpv=true \
  -Dcplayer=false -Dbuild-date=false -Dzlib=enabled -Dvector=enabled $mpv

# One file per library, under the name the binaries load it by.
case $os in
  Darwin)
    cp "$deps/bin/ffmpeg" "$deps/bin/ffprobe" "$dist/bin/"
    mkdir "$dist/lib"
    for f in "$deps"/lib/lib*.*.dylib; do
      case $f in *.*.*.*.dylib) ;; *) cp -L "$f" "$dist/lib/" ;; esac
    done
    strip -x "$dist"/bin/* "$dist"/lib/*
    # meson names libmpv by its install path, and Swift adds rpaths into the
    # build machine's toolchain; libmpv loads the Swift runtime from /usr/lib/swift
    # by absolute path anyway.
    lib=$dist/lib/libmpv.2.dylib
    install_name_tool -id @rpath/libmpv.2.dylib "$lib"
    for r in $(otool -l "$lib" | sed -n 's/^ *path \(.*\) (offset .*/\1/p'); do install_name_tool -delete_rpath "$r" "$lib"; done
    codesign -f -s - "$lib"
    # What the app links at build time.
    ln -s libmpv.2.dylib "$dist/lib/libmpv.dylib"
    ;;
  Windows)
    # Not shaderc's and libaom's tools, nor the SPIRV-Tools DLL nothing loads.
    cp "$deps"/bin/ffmpeg.exe "$deps"/bin/ffprobe.exe "$deps"/bin/av*.dll "$deps"/bin/sw*.dll \
      "$deps"/bin/libmpv-2.dll "$deps"/bin/libshaderc_shared.dll "$deps"/bin/libspirv-cross-c-shared.dll "$dist/bin/"
    "$cross-strip" --strip-unneeded "$dist"/bin/*
    ;;
  *)
    cp "$deps/bin/ffmpeg" "$deps/bin/ffprobe" "$dist/bin/"
    mkdir "$dist/lib"
    for f in "$deps"/lib/lib*.so.*; do
      case $f in *.so.*.*) ;; *) cp -L "$f" "$dist/lib/" ;; esac
    done
    strip --strip-unneeded "$dist"/bin/* "$dist"/lib/*
    # What the app links at build time.
    ln -s libmpv.so.2 "$dist/lib/libmpv.so"
    ;;
esac
[ -n "$cross" ] || "$dist/bin/ffmpeg" -hide_banner -L | grep -q 'GNU Lesser General Public'
rm -rf "$deps"
cp "$dir/deps.sh" "$dist/"

echo "$dist" >&3
