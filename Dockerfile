FROM oven/bun:1.4-slim AS build
WORKDIR /src
COPY package.json bun.lock ./
COPY packages/cli/package.json packages/cli/
COPY packages/core/package.json packages/core/
COPY packages/api/package.json packages/api/
COPY packages/web/package.json packages/web/
RUN bun install --frozen-lockfile
COPY packages packages
RUN bun run --cwd packages/web build \
  && cd packages/cli && bun build --compile --minify src/main.ts --outfile /skoop

FROM debian:trixie-slim
# ffmpeg drives streaming, trickplay, embedded subtitles and poster encoding;
# the grep fails the build if Debian's package ever loses its AV1 encoders.
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg \
  && rm -rf /var/lib/apt/lists/* \
  && ffmpeg -hide_banner -encoders | grep -qE 'libaom-av1|libsvtav1'
COPY --from=build /skoop /usr/local/bin/skoop
ENV SKOOP_HOME=/config
VOLUME ["/config"]
ENTRYPOINT ["skoop"]
CMD ["daemon"]
