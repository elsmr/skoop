#!/usr/bin/env sh
# `changeset version`, then each component whose version it moved, as
# `<component>=<new version>` lines (server, web, desktop, tv): the release
# workflow appends them to its outputs and runs only those components' jobs.
# Without changesets (.changeset/*.md) it changes and prints nothing.
# A web bump patch-bumps the server, which depends on it (.changeset/config.json
# updateInternalDependencies).
set -eu
cd "$(dirname "$0")/.."

versions() {
  bun -e 'for (const [c, dir] of [["server", "cli"], ["web", "web"], ["desktop", "desktop"], ["tv", "tv"]])
    console.log(`${c}=${(await Bun.file(`packages/${dir}/package.json`).json()).version}`)'
}

ls .changeset/*.md > /dev/null 2>&1 || exit 0
before=$(versions)
bunx changeset version >&2
versions | grep -vxF "$before" || true
