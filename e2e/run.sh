#!/usr/bin/env bash
# The suite needs ffmpeg, Chromium and the rqbit addon built for Linux; the
# Playwright image has Chromium, the rest is installed or built here. The repo
# is copied in, not mounted, so the container's bun install never touches the
# host node_modules (nor its cargo output).
set -euo pipefail
cd "$(dirname "$0")/.."
IMAGE=mcr.microsoft.com/playwright:v1.63.0-noble
docker run --rm -v "$PWD":/repo:ro -w /src "$IMAGE" bash -euo pipefail -c '
  tar -C /repo --exclude=node_modules --exclude=.git --exclude=dist --exclude=target --exclude="*.node" -cf - . | tar -xf -
  apt-get -qq update >/dev/null && apt-get -qq install -y ffmpeg curl build-essential >/dev/null
  curl -fsSL https://sh.rustup.rs | sh -s -- -y -q --profile minimal
  . "$HOME/.cargo/env"
  npm install -g bun >/dev/null 2>&1
  bun install --frozen-lockfile
  bun run build:rqbit
  bun run build
  bun test --timeout 60000 "${@:-e2e}"
' -- "$@"
