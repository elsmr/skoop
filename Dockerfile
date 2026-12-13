# syntax=docker/dockerfile:1
# package.json's packageManager; CI fails when this default drifts from it.
ARG BUN_VERSION=1.4.5
# The torrent engine's addon (packages/rqbit), named as packages/rqbit/index.js
# requires it. Built natively per target platform like ffmpeg below, so the
# cdylib links against that platform's glibc without a cross toolchain.
# The crates compile against a stub first, so an edit under src/ reuses that
# layer; touch makes cargo see the real lib.rs as newer than the stub.
FROM rust:1-slim-trixie AS rqbit
WORKDIR /rqbit
COPY packages/rqbit/Cargo.toml packages/rqbit/Cargo.lock packages/rqbit/build.rs ./
COPY packages/rqbit/librqbit librqbit
RUN mkdir src && touch src/lib.rs && cargo build --release --locked && rm -r src
COPY packages/rqbit/src src
RUN touch src/lib.rs && cargo build --release --locked \
  && mkdir /out \
  && cp target/release/libskoop_rqbit.so "/out/rqbit.linux-$([ "$(dpkg --print-architecture)" = arm64 ] && echo arm64 || echo x64)-gnu.node"

# Runs on the host's architecture and names no target, so a multi-platform
# build installs and builds the web app once for all of them.
FROM --platform=$BUILDPLATFORM oven/bun:${BUN_VERSION}-slim AS web
WORKDIR /src
COPY --parents package.json bun.lock packages/*/package.json ./
RUN bun install --frozen-lockfile
# The Rust sources reach the image only as the rqbit stage's addon.
COPY --exclude=rqbit/src --exclude=rqbit/librqbit --exclude=rqbit/Cargo.* --exclude=rqbit/build.rs packages packages
RUN bun run --cwd packages/web build

# Cross-compiles for the target, so an arm64 image is not a QEMU-emulated Bun.
FROM web AS build
ARG TARGETARCH
COPY --from=rqbit /out/ packages/rqbit/
RUN cd packages/cli \
  && bun build --compile --minify --target="bun-linux-$([ "$TARGETARCH" = arm64 ] && echo arm64 || echo x64)" src/main.ts --outfile /skoop

# ffmpeg drives streaming, trickplay, embedded subtitles, poster encoding and
# skip detection. Debian's build drags in 400 MB of codecs and X; this one
# links only what the code asks for (encoders libx264 / libsvtav1 / libwebp / ac3 /
# mjpeg, png, the chromaprint muxer, dav1d) plus the three hardware decode paths
# (cuda via ffnvcodec, PTX for scale_cuda via clang; vaapi for Intel and AMD).
# Built natively per target platform: a cross-compiled ffmpeg is not worth
# the configure gymnastics for a stage that is cached.
FROM debian:trixie-slim AS ffmpeg
ARG FFMPEG_VERSION=9.0.2
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    build-essential clang nasm pkg-config curl ca-certificates xz-utils zlib1g-dev \
    libx264-dev libsvtav1enc-dev libdav1d-dev libwebp-dev libchromaprint-dev libva-dev libdrm-dev libffmpeg-nvenc-dev \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /ffmpeg
RUN curl -fsSL "https://ffmpeg.org/releases/ffmpeg-$FFMPEG_VERSION.tar.xz" | tar -xJ --strip-components=1 \
  && ./configure --prefix=/usr --libdir="/usr/lib/$(gcc -print-multiarch)" \
    --enable-gpl --enable-shared --disable-static --disable-doc --disable-ffplay --disable-debug \
    --enable-libx264 --enable-libsvtav1 --enable-libdav1d --enable-libwebp --enable-chromaprint \
    --enable-vaapi --enable-libdrm --enable-ffnvcodec --enable-cuda-llvm \
    --disable-sdl2 --disable-xlib --disable-libxcb --disable-vulkan --disable-opencl \
  && make -j"$(nproc)" install \
  && ffmpeg -hide_banner -encoders | grep -q ' libx264 ' \
  && ffmpeg -hide_banner -encoders | grep -q ' libsvtav1 ' \
  && ffmpeg -hide_banner -encoders | grep -q ' libwebp ' \
  && ffmpeg -hide_banner -encoders | grep -q ' png ' \
  && ffmpeg -hide_banner -muxers | grep -q ' chromaprint ' \
  && ffmpeg -hide_banner -hwaccels | grep -qx vaapi \
  && ffmpeg -hide_banner -hwaccels | grep -qx cuda \
  && ffmpeg -hide_banner -filters | grep -q ' scale_cuda '
# The VAAPI drivers, after the ffmpeg build so every variant shares it. NVIDIA
# needs none here: the container toolkit mounts libcuda from the host.
#   full   Intel (amd64) and AMD, the default
#   intel  Intel's iHD (amd64 only)
#   amd    Mesa's radeonsi, which brings LLVM: most of the full image's weight
#   slim   none; software decoding, or NVIDIA
FROM ffmpeg AS gpu
ARG GPU=full
RUN arch="$(dpkg --print-architecture)" \
  && case "$GPU" in \
    full) pkgs="mesa-va-drivers $([ "$arch" != amd64 ] || echo intel-media-va-driver libigdgmm12)" ;; \
    intel) [ "$arch" = amd64 ] || { echo "GPU=intel is amd64 only" >&2; exit 1; }; pkgs="intel-media-va-driver libigdgmm12" ;; \
    amd) pkgs="mesa-va-drivers" ;; \
    slim) pkgs="" ;; \
    *) echo "GPU must be full, intel, amd or slim, not $GPU" >&2; exit 1 ;; \
  esac \
  && if [ -n "$pkgs" ]; then apt-get update && apt-get install -y --no-install-recommends $pkgs && rm -rf /var/lib/apt/lists/*; fi
# The runtime closure for a distroless final stage: both binaries, every
# library ldd resolves for them and for the VAAPI drivers (dlopen'd, so ldd
# has to be asked about them too), and the drivers themselves. libc, libm,
# libstdc++ and libgcc_s stay out: the base image ships them and mixing two
# glibcs is how a loader crashes. ldd reports /lib/…, a symlink to /usr/lib
# here and in the base image, so paths are rewritten rather than laid over
# that symlink. Mesa's *_drv_video.so are symlinks into one libgallium, hence
# the readlink.
RUN T="$(gcc -print-multiarch)" && mkdir /out \
  && drivers="$(ls /usr/lib/"$T"/dri/*_drv_video.so 2>/dev/null || true)" \
  && { ldd /usr/bin/ffmpeg /usr/bin/ffprobe $drivers | awk '/=> \//{sub("^/lib/", "/usr/lib/", $3); print $3}'; \
       [ -z "$drivers" ] || readlink -f $drivers; } \
    | sort -u | grep -vE '/(libc|libm|libdl|libpthread|librt|libstdc\+\+|libgcc_s)\.so' \
    | xargs cp -L --parents -t /out \
  && cp -a --parents /usr/bin/ffmpeg /usr/bin/ffprobe $drivers /out

FROM oven/bun:${BUN_VERSION}-slim AS bun

# `bun run dev:docker`: the dev stack (e2e/dev.ts) from source on the image's
# ffmpeg, sources synced in by compose watch. Debian because bun install and
# compose watch need a shell. Not the default target.
FROM debian:trixie-slim AS dev
COPY --from=gpu /out /
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /src
COPY --parents package.json bun.lock e2e/package.json packages/*/package.json ./
RUN bun install --frozen-lockfile
COPY . .
COPY --from=rqbit /out/ packages/rqbit/
CMD ["bun", "e2e/dev.ts"]

# glibc 2.41, libstdc++, CA certificates, tzdata, a writable /tmp (the
# embedded rqbit addon is extracted there) and nothing else: no shell, no
# package manager. Same glibc as the ffmpeg stage, so its .so files fit.
FROM gcr.io/distroless/cc-debian13
COPY --from=gpu /out /
COPY --from=build /skoop /usr/local/bin/skoop
ENV SKOOP_HOME=/config
# A container's loopback is unreachable; bind everywhere like every other self-hosted image.
ENV SKOOP_DAEMON__LISTEN=0.0.0.0:5700
VOLUME ["/config"]
ENTRYPOINT ["skoop"]
CMD ["daemon"]
