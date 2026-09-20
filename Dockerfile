# The build stage runs on the host's architecture and cross-compiles for the
# target's, so an arm64 image is not a QEMU-emulated `bun install`.
FROM --platform=$BUILDPLATFORM oven/bun:1.4-slim AS build
ARG TARGETARCH
WORKDIR /src
COPY package.json bun.lock ./
COPY packages/cli/package.json packages/cli/
COPY packages/core/package.json packages/core/
COPY packages/api/package.json packages/api/
COPY packages/cast/package.json packages/cast/
COPY packages/subtitles/package.json packages/subtitles/
COPY packages/receiver/package.json packages/receiver/
COPY packages/web/package.json packages/web/
RUN bun install --frozen-lockfile
COPY packages packages
RUN bun run --cwd packages/web build \
  && cd packages/cli \
  && bun build --compile --minify --target="bun-linux-$([ "$TARGETARCH" = arm64 ] && echo arm64 || echo x64)" src/main.ts --outfile /skoop

FROM debian:trixie-slim AS runtime
# ffmpeg drives streaming, trickplay, embedded subtitles and poster encoding;
# the grep fails the build if Debian's package ever loses its AV1 encoders.
# The Intel VAAPI driver is for trickplay on the GPU (enrich.trickplay.hwaccel_device,
# run with --device /dev/dri); idle otherwise, and amd64-only in Debian.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
    $([ "$(dpkg --print-architecture)" = amd64 ] && echo intel-media-va-driver) \
  && rm -rf /var/lib/apt/lists/* \
  && ffmpeg -hide_banner -encoders | grep -qE 'libaom-av1|libsvtav1'

# `bun run dev:docker`: the dev stack (e2e/dev.ts) from source on this
# runtime, sources synced in by compose watch. Not the default target.
FROM runtime AS dev
COPY --from=oven/bun:1.4-slim /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /src
COPY package.json bun.lock ./
COPY e2e/package.json e2e/
COPY packages/cli/package.json packages/cli/
COPY packages/core/package.json packages/core/
COPY packages/api/package.json packages/api/
COPY packages/cast/package.json packages/cast/
COPY packages/subtitles/package.json packages/subtitles/
COPY packages/receiver/package.json packages/receiver/
COPY packages/web/package.json packages/web/
RUN bun install --frozen-lockfile
COPY . .
CMD ["bun", "e2e/dev.ts"]

FROM runtime
COPY --from=build /skoop /usr/local/bin/skoop
ENV SKOOP_HOME=/config
# A container's loopback is unreachable; bind everywhere like every other self-hosted image.
ENV SKOOP_DAEMON__LISTEN=0.0.0.0:5700
VOLUME ["/config"]
ENTRYPOINT ["skoop"]
CMD ["daemon"]
