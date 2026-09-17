#!/usr/bin/env bash
# The suite needs glibc ≥ 2.38 (rqbit-napi), ffmpeg and Chromium; the
# Playwright image has all but ffmpeg. The repo is copied in, not mounted,
# so the container's bun install never touches the host node_modules.
set -euo pipefail
cd "$(dirname "$0")/.."
IMAGE=mcr.microsoft.com/playwright:v1.63.0-noble
docker run --rm -v "$PWD":/repo:ro -w /src "$IMAGE" bash -euo pipefail -c '
  tar -C /repo --exclude=node_modules --exclude=.git --exclude=dist -cf - . | tar -xf -
  apt-get -qq update >/dev/null && apt-get -qq install -y ffmpeg >/dev/null
  npm install -g bun >/dev/null 2>&1
  bun install --frozen-lockfile
  bun run build
  bun run --cwd packages/web pack
  bun test --timeout 60000 "${@:-e2e}"
' -- "$@"
