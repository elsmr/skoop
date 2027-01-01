# Contributing

## Setup

Bun (`package.json`'s `packageManager`, the one version CI, releases and the Dockerfile use), ffmpeg and a Rust toolchain (rustup) for the torrent engine's addon, `packages/rqbit`.
The e2e suite also wants Chromium (`bun run --cwd e2e playwright install chromium`); `e2e:docker`
covers hosts that lack it.

```sh
bun install
bun run build:rqbit       # packages/rqbit/rqbit.<os>-<arch>.node (gitignored); again after editing its Rust
bun run check             # oxlint + oxfmt --check + tokens:check + tsc for every package + unit tests; what CI runs first
bun run check:affected    # the same, on what changed since origin/main only (or a base you pass)
```

## Running it

```sh
bun run dev:stack         # everything from source, reloading on edit; --otel, --lan below
bun run dev:docker        # the same on the image's Debian + ffmpeg; PORT= to move it off :5173
bun run dev <command>     # the CLI alone, state in packages/cli/.dev
bun run dev:web           # the UI alone with HMR, /api etc. proxied to SKOOP_DAEMON (default :5700)
bun run build:web         # packages/web/dist; `bun run dev daemon` serves it once it exists, API only before
```

`dev:stack` (`e2e/dev.ts`) is the fast path. It starts one `Bun.serve` that stands in for every
provider — Cinemeta, a Torznab indexer, the poster host — an in-process rqbit session seeding a
two-second test pattern, and a daemon on a fresh temporary `SKOOP_HOME` wired to both. It creates
the owner (`dev` / `dev-password`) and a viewer (`guest` / `guest-password`), downloads a small
fictional library, and puts the HMR server in front. Nothing reaches the internet:
`SKOOP_E2E_UPSTREAM` makes `adapters/http.ts` and `adapters/images.ts` rewrite `https://host/path`
to `$FAKE/host/path`, so every provider call lands on the fake, and keeps the torrent engine off
the DHT and UPnP and Cast off mDNS (a TV on `--lan` types the address the banner prints).
`SKOOP_E2E_FREE_GB` is the free space the daemon sees, so the fakes' multi-GB releases fit the
same on any disk. The daemon runs under `bun --watch`
and the UI under Bun's HMR, so edits show up without a restart; Ctrl-C stops everything and
deletes its temporary directories.

Each worktree gets a slot, kept in `.dev/slot`: web on 5173 + 10×slot, daemon on 5701 + 10×slot
(never 5700, a real install's). Stacks in different worktrees run side by side, and a worktree
keeps its addresses across restarts. `PORT` and `DAEMON_PORT` override. A new worktree needs only
`bun install` and `bun run build:rqbit`.

**The TV app.** The stack approves every TV sign-in as `dev`, so the app only needs the address:

- the emulator: `10.0.2.2:<daemon port>`;
- a box attached over adb: `localhost:<daemon port>`, forwarded by `adb reverse`, which the stack
  sets up when it starts and removes when it stops;
- a box on the network without adb: `bun run dev:stack --lan`, and pick the daemon from the list.
  `--lan` listens on every interface, so `dev` / `dev-password` work from the whole network while
  it runs.

Only one stack sets up adb at a time: the first to start with a device attached takes
`$(git rev-parse --git-common-dir)/skoop-tv.lock`, and the others print who holds it.

**The Cast receiver** (`packages/receiver`). Releases are `bun run --cwd packages/receiver build`,
served from Cloudflare Pages under app `41EBC311`. To try a change on a TV, register an unpublished
Custom Receiver in the Cast Developer Console with its URL at
`http://<this machine's LAN IP>:<port>/` (plain HTTP is allowed before publishing, `localhost` is not),
and register the TV's Cast serial number there too. Then:

```sh
bun packages/receiver/index.html --host=0.0.0.0 --port=<port>   # development build: console.debug kept
SKOOP_CAST__APP_ID=<that app id> bun run dev:stack --lan        # the TV streams from the daemon, so --lan
```

Cast from the web app; the receiver's console is at `chrome://inspect` or `http://<TV IP>:9222`.

The catalogue (`e2e/harness.ts`) is invented titles with ids below any real IMDb id. Each is there
for a state: playable, stalled at 0%, followed with an unaired episode, catalogue-only for Add,
two films sharing a name. Add to `EXTRAS` when a state is missing; tests reference only `MOVIE`,
`SHOW` and `TWINS`.

`dev:docker` is `compose.dev.yml`: the `dev` target of the Dockerfile (the runtime stage plus a
`bun` binary) with sources synced in by compose watch, no bind mount, so the container's
`node_modules` never meets the host's. Use it when the difference between your ffmpeg and Debian's
matters.

## Testing

```sh
bun test packages         # unit tests, colocated *.test.ts
bun run e2e               # builds the binary, then drives it black-box against the same fakes
bun run e2e <file> -t <name>  # one file or test of it
bun run e2e:affected      # only the e2e files a change reaches (web alone: web.test.ts, oidc.test.ts); nothing for docs or tv
bun run e2e:docker        # the suite inside the Playwright image
bun run bench             # parsers and ffmpeg passes on synthetic fixtures; CI tracks p50 per push to main
```

`e2e/` runs the real binary and a real daemon: `skoop download` over the CLI, the web app in Chromium,
downloads through the builtin client. It tests the artefact, so it builds first — a green run says
nothing about source that hasn't been built. CI runs `check` and `e2e` on every push to main and
every PR, and `bench` on main.

The engine is librqbit 8.1.1 from crates.io (upstream commit 00b9748), vendored in
`packages/rqbit/librqbit` because the changes reach internals its API does not expose; `src/` next
to it is the napi binding. Each change to the vendored crate carries a `// skoop:` comment saying
why, so `grep -rn "skoop:" packages/rqbit/librqbit` is the patch set. Its unit tests, which CI runs
too (the lockfile copy pins it to the addon's dependency versions):

```sh
cd packages/rqbit && cp Cargo.lock librqbit/ && cargo test --manifest-path librqbit/Cargo.toml --target-dir target/librqbit-test --lib
```

## Architecture

A Bun workspace. `packages/std` is what every package builds on (results, `parseJson`, backoff);
`packages/contract` is every shape that crosses a boundary; `packages/core` is the
library; `packages/cli` is the binary and the only thing that talks to a terminal; `packages/api` is
everything the daemon serves over HTTP; `packages/web` is the React UI (motion, zustand), bundled into
static files the binary embeds and `@skoop/api` serves from memory; `packages/ui` is its design system:
the primitives (shadcn on radix), the tokens in `tokens/*.json` (`bun run --cwd packages/ui tokens` writes
`src/tokens.css`, `src/tokens.ts` and the TV's `Tokens.kt`; `tokens:check` refuses a hard-coded value in web or ui unless
its line says `token-exempt: <why>`) and the Storybook that shows them (`bun run --cwd packages/ui sb`); it
knows nothing of the app. `cast`, `subtitles` and `receiver` are what their names say; `tv` is the Android
TV app.

`@skoop/contract` is what another frontend or a plugin builds against, so it depends on nothing of
ours but `@skoop/std/result`, and on valibot. A shape lives there when it leaves a package: the HTTP API
(`api.ts`: request bodies and query strings the daemon validates, responses it builds, SSE and Cast
messages), rows that go on the wire (`domain.ts`), settings stored both in config.toml and the
database (`settings.ts`), and the interfaces providers, clients, players and enrichers implement
(`ports.ts`). Each is a valibot schema with its type inferred from it, and that type is what
crosses the wire: days and moments stay ISO strings (code that computes with one parses it there),
and a request's type is its body as sent, before the daemon fills in defaults. `bun run schema`
writes every schema to `schema/wire.json` and, from that, the TV app's `wire/Wire.kt`, so the TV
compiles against the daemon's current shapes; the tests fail while either is stale. db/schema.ts
checks at compile time that each table reads back exactly its contract shape. A shape used by one
package stays in that package.

Which package may import which, and inside core which layer may import which, is one table in
`lint/skoop.js` (`skoop/layers`); `import/no-cycle` refuses cycles. The web app and the receiver
take only types from the contract (and the valibot-free `@skoop/contract/ids` and `/keys`) plus `@skoop/std`, so no
schema or server code reaches a browser bundle. Core's layers:

```
log · telemetry · auth · files    shared by everyone
vocabulary/               pure: parse, match, naming, quality
plan/                     pure + filesystem: import, organize, library, search, wants, scope, subtitles, trickplay, disk
adapters/                 one file per provider or external binary (ffprobe, ffmpeg); may use vocabulary and plan, never db or flow
config                    config.toml's schema, mounting each enricher's own block; of adapters, only adapters/index.ts reads it
db/                       bun:sqlite; schema.ts (drizzle, the source for migrations); knows only the contract and the shared files
flow/                     metadata, enrich, follow, pipeline — where db, plan and adapters meet
index.ts                  the public surface cli and api import
```

The daemon's whole HTTP surface — `/health`, `/hooks`, `/api`, `/events`, `/images`, the web app —
is `@skoop/api`. Every JSON route is a row of `packages/contract/src/ops.ts`: method, path, scope,
valibot schemas for params, query, body and reply, a summary, and for some a `tool` with MCP
annotations. `ops.ts` in `@skoop/api` turns the table into routes; the handlers live in one file per
resource (`downloads.ts`, `items.ts`, `settings.ts`, …), typed by the table, so a handler that
returns the wrong shape does not compile. `mcp.ts` serves the rows with a `tool` at `/mcp`, run by
the same handlers. Streams, images, hooks and `/events` are hand-written routes. `oauth.ts` is the
authorization server; `http.ts` holds the plumbing, and `api.ts` puts it together. `skoop daemon` only boots
the pipeline, watches directories, runs the timer and calls `Bun.serve` on it.

Errors are values (`neverthrow`, wrapped in `@skoop/std/result`); `throw` is a lint error.
A promise that rejects with nobody waiting ends the daemon, so in server code a bare `void promise` is one
too: catch it, or wrap one that cannot reject in `fromSafe`. Files are written with `replaceFile` and
renamed or deleted through `patient` (`core/src/files.ts`), as Windows refuses while another program has them open.
Anything that arrives as bytes (HTTP body, SQLite row, TOML) goes through a valibot schema before
it gets a type. Outbound HTTP goes through `adapters/http.ts` — a bare `fetch` in an adapter is
what makes a test reach the internet.

Schema changes are new drizzle migration steps (`packages/core/drizzle/`), never edits to an
existing one: databases exist in the wild.

## Logs, traces and metrics

One process, one log: `packages/core/src/log.ts` exports `log`, which every layer imports and the
entry point (`cli/src/main.ts`) points at its sinks once — the terminal (`cli/src/log.ts`) and, when
exporting, OpenTelemetry. Until then it is silent, so tests and library callers need nothing. Each
line picks up `trace_id`/`span_id` from the active span; `log.with({ download })` binds fields locally.

Levels mean something:

- **error**: something failed and a person should look — a 5xx, a download that could not advance, a crash.
- **warn**: degraded but carrying on — a provider down, a GPU fallback, a refused login, a hook for nobody.
- **info**: state an operator follows, a few lines per user action — events, logins, casts, passes that moved something.
- **debug**: the decisions and the I/O behind them — provider calls, rankings, spawned binaries, every request.

A failure that is handled and carried past is `log.failure(f)` (warn unless told otherwise). A
failure that becomes a 5xx is logged once, by the request wrapper in `api/src/http.ts`, never by the
handler.
Never log a URL's query string or a header: provider keys and access tokens ride there.

Spans and metrics go through `packages/core/src/telemetry.ts`: `inSpan` around a unit of work
(`ResultAsync` in, `ResultAsync` out, a failure marks the span), `instruments.*` for histograms and
counters, `gauge` for a count that already lives somewhere. Everything is a no-op until
`cli/src/telemetry.ts` installs the SDK; without an OTLP endpoint only trace ids are made, so the ids
in the logs work for everyone.

The web app is laid out by feature: `library/`, `title/`, `add/`, `activity/`, `settings/`, `player/`
and `auth/` each hold their page and what only it uses; `shared/` is what several use, and primitives
come from `@skoop/ui`; `api/` is the daemon client, one file per resource. `App.tsx`, `Overlays.tsx`,
`routes.ts`, `keys.ts` and `prefs.ts` sit at the root because every feature meets there.

In the web app, state lives in the URL where it can (routes, library filters), in a page while only
that page needs it, and otherwise in one of a few zustand stores: `useLive` and `useWatch` (`api/status.ts` and `api/watch.ts`,
what the daemon pushes and this user's positions), `usePrefs` and `useMe` (`prefs.ts`, this browser's
choices and the account's), `useHidden` (`activity/dismissed.ts`). Read a store with a selector, so a component
re-renders only for the slice it shows; `App` opens the one SSE connection (`connectLive`).

The web app and the receiver log only with `console.debug`; oxlint refuses the rest of `console`, and
their `build.ts` drops every call, arguments included, so a release carries none. The TV app uses
`android.util.Log` (tag `skoop`), and R8 strips it from release builds.

When the daemon runs at debug and exports, the web app exports too: `/api/telemetry` says so, the
page then loads the HyperDX browser SDK (a chunk of its own, fetched by nobody else) and sends spans,
console lines and session replays to `/otel/v1/*`, which the daemon relays to its own collector
(`api/src/otel.ts`). Its requests join the daemon's traces; sessions are in `hyperdx_sessions`.

To look at all of it on the dev stack, `bun run dev:stack --otel`. It starts ClickStack
(`compose.dev.yml`, ~20 s cold, left running for the next stack) and exports to it; HyperDX is on
:8080. Every worktree exports to the same instance, tagged `skoop.worktree=<directory name>`. The
ClickHouse tables answer SQL too, which is quicker than the UI for an agent:

```sh
q() { docker exec skoop-dev-clickstack-1 clickhouse-client -q "$1"; }
W="ResourceAttributes['skoop.worktree'] = 'skoop'"                  # your worktree's directory name
# slowest spans in the last 15 minutes
q "SELECT SpanName, count() n, round(quantile(0.95)(Duration)/1e6) p95_ms FROM otel_traces
   WHERE $W AND Timestamp > now() - INTERVAL 15 MINUTE GROUP BY SpanName ORDER BY p95_ms DESC LIMIT 20"
# warnings and errors
q "SELECT Timestamp, ServiceName, Body FROM otel_logs WHERE $W AND SeverityText IN ('warn', 'error')
   ORDER BY Timestamp DESC LIMIT 50"
# one trace, by the trace_id on a daemon.log line
q "SELECT SpanName, round(Duration/1e6, 1) ms, SpanAttributes FROM otel_traces WHERE TraceId = '<id>' ORDER BY Timestamp"
docker compose -f compose.dev.yml --profile otel down                # when done; nothing is kept
```

`dev:docker` has no Docker inside it; set `OTEL_EXPORTER_OTLP_ENDPOINT=http://clickstack:4318`
there instead (see `compose.dev.yml`).

## Commits

`scope: what changed, as a sentence` — `web: header — All is Home; …`, `images: a title's poster is
fetched with its metadata`. Scopes are package names or `dev`, `db`, `init`, `docs`. One change
per commit; the message says what is true afterwards, not what was done.

## Releases

`packaging/release.sh [version]` builds three binaries (Linux `x64` and `arm64`, and an
experimental `windows-x64` zip) and `SHA256SUMS` into `packages/cli/dist/release`, cross-compiled
on whatever host runs it once `packages/rqbit` holds all three targets' addons (the workflow builds
each on its own runner).

Four components have their own version, changelog and release: the server `skoop`
(`packages/cli`: binaries, image), the web app `@skoop/web`, the desktop app
`@skoop/desktop` and the TV app `@skoop/tv`. A PR that should ship adds a changeset: `bunx
changeset`, pick each component it changes, then patch, minor or major, and write the line that
goes in that package's `CHANGELOG.md`. The web app ships inside the server and the server inside
the desktop app, so a web changeset patch-bumps both, and a server one the desktop app. Changesets gather on main; merging releases nothing.

`gh workflow run release.yml` (or "Run workflow" on GitHub) releases everything that is waiting: it runs `packaging/version.sh`
(`changeset version`, then which versions moved), commits the bumps to main as `dev: release
server 0.1.4, web 0.1.1` and publishes a release per moved component:

- `server-v<version>`: every binary, `SHA256SUMS` and the ghcr.io image tagged with
  the version and `:latest`; its notes add the web app's when it moved. The only release marked
  the repository's latest, so `install.sh` finds it.
- `tv-v<version>`: `skoop-tv.apk`, signed with the `SKOOP_TV_KEYSTORE` secret, its versionCode
  from the TV version. Its APK also replaces the one on the rolling `tv-latest` release.
  The bundle goes to internal testing on Google Play; there is no key for that, Google Cloud trusts
  the workflow on main.
- `desktop-v<version>`: the Windows installer and the macOS `.dmg`.

macOS and Windows files are signed by `packaging/codesign.ts` with our own certificate; its
fingerprint is in the README. It needs `SKOOP_CODESIGN_P12` (the key's path) and
`SKOOP_CODESIGN_PASSWORD`, and for Windows files `osslsigncode`; without the key a build works and
is unsigned (ad hoc on macOS). In the workflow both are secrets, the first one the file in base64.
A new certificate makes macOS ask again for what it had granted the app, so keep a copy of the key.

With `-f component=tv -f version=x.y.z` it builds that one component and publishes only with
`-f publish=true`. To test each channel without publishing anything:

```sh
packaging/release.sh                                          # the tarballs; run a Linux one under debian:trixie-slim to check it
docker run -d -p 5000:5000 registry:2                         # a throwaway registry, then the multi-arch image against it:
docker buildx build --platform linux/amd64,linux/arm64 --push -t localhost:5000/skoop:dev .
```

The TV app and the server agree through `API_LEVEL` in `@skoop/contract`, which `/health`
reports and `bun run schema` copies into the TV's `Wire.kt`: bump it with a wire change an app
built against the old level cannot follow. The TV asks for an update of the server below its
`MIN_API_LEVEL` (`net/Daemon.kt`) and of itself above its `API_LEVEL`. The desktop shell reports
its `IPC_LEVEL` (`packages/desktop/src/main.rs`) and version to every page; the web app uses the
shell's commands only from `DESKTOP_IPC` (`player/native.ts`) up, and otherwise behaves as in a
browser and offers the update.
