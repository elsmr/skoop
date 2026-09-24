# Contributing

## Setup

Bun ≥ 1.4 and ffmpeg. The e2e suite also wants Chromium (`bun run --cwd e2e playwright install chromium`)
and glibc ≥ 2.38 on Linux; `e2e:docker` covers hosts that lack either.

```sh
bun install
bun run check             # oxlint + oxfmt --check + tsc for every package + unit tests; what CI runs first
```

## Running it

```sh
bun run dev:stack         # everything from source, reloading on edit
bun run dev:docker        # the same on the image's Debian + ffmpeg; PORT= to move it off :5173
bun run dev <command>     # the CLI alone, state in packages/cli/.dev
bun run dev:web           # the UI alone with HMR, /api etc. proxied to SKOOP_DAEMON (default :5700)
bun run build:web         # packages/web/dist; `bun run dev daemon` serves it once it exists, API only before
```

`dev:stack` (`e2e/dev.ts`) is the fast path. It starts one `Bun.serve` that stands in for every
provider — Cinemeta, a Torznab indexer, the poster host — an in-process rqbit session seeding a
two-second test pattern, and a daemon on a fresh temporary `SKOOP_HOME` wired to both. It creates
the owner (`dev` / `dev-password`), downloads a small fictional library, and puts the HMR server in
front. Nothing reaches the internet: `SKOOP_E2E_UPSTREAM` makes `adapters/http.ts` and
`adapters/images.ts` rewrite `https://host/path` to `$FAKE/host/path`, so every provider call lands
on the fake. The daemon runs under `bun --watch` and the UI under Bun's HMR, so edits show up
without a restart; Ctrl-C removes everything.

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
bun run e2e:docker        # the suite inside the Playwright image
bun run bench             # parsers and ffmpeg passes on synthetic fixtures; CI tracks p50 per push to main
```

`e2e/` runs the real binary and a real daemon: `skoop download` over the CLI, the web app in Chromium,
downloads through the builtin client. It tests the artefact, so it builds first — a green run says
nothing about source that hasn't been built. CI runs `check` and `e2e` on every push to main and
every PR, and `bench` on main.

## Architecture

A Bun workspace. `packages/contract` is every shape that crosses a boundary; `packages/core` is the
library; `packages/cli` is the binary and the only thing that talks to a terminal; `packages/api` is
everything the daemon serves over HTTP; `packages/web` is the React UI (shadcn, motion), bundled into
static files the binary embeds and `@skoop/api` serves from memory; `cast`, `subtitles` and
`receiver` are what their names say; `tv` is the Android TV app.

`@skoop/contract` is what another frontend or a plugin builds against, so it depends on nothing of
ours, only valibot and neverthrow. A shape lives there when it leaves a package: the HTTP API
(`api.ts`: request bodies the daemon validates, responses it builds, SSE and Cast messages), rows
that go on the wire (`domain.ts`), settings stored both in config.toml and the database
(`settings.ts`), and the interfaces providers, clients, players and enrichers implement (`ports.ts`).
Each is a valibot schema with its type inferred from it; `@skoop/contract/wire` is the same types as
a client holds them after JSON. db/schema.ts checks at compile time that each table reads back
exactly its contract shape. A shape used by one package stays in that package.

Which package may import which, and inside core which layer may import which, is one table in
`lint/skoop.js` (`skoop/layers`); `import/no-cycle` refuses cycles. The web app and the receiver
take only types from the contract (and the valibot-free `@skoop/contract/ids`), so no schema or
server code reaches a browser bundle. Core's layers:

```
log · telemetry · auth    shared by everyone
vocabulary/               pure: parse, match, naming, quality
plan/                     pure + filesystem: import, organize, library, search, wants, scope, subtitles, trickplay, disk
adapters/                 one file per provider or external binary (ffprobe, ffmpeg); may use vocabulary and plan, never db or flow
config                    config.toml's schema, mounting each enricher's own block; of adapters, only adapters/index.ts reads it
db/                       bun:sqlite; schema.ts (drizzle, the source for migrations); knows only the contract and the shared files
flow/                     metadata, enrich, follow, pipeline — where db, plan and adapters meet
index.ts                  the public surface cli and api import
```

The daemon's whole HTTP surface — `/health`, `/hooks`, `/api`, `/events`, `/images`, the web app —
is `@skoop/api`: one file of routes per resource (`downloads.ts`, `items.ts`, `settings.ts`, …),
the plumbing they share in `http.ts`, and `api.ts` putting them together. `skoop daemon` only boots
the pipeline, watches directories, runs the timer and calls `Bun.serve` on it.

Errors are values (`neverthrow`, wrapped in `@skoop/contract`'s `result.ts`); `throw` is a lint error.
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

The web app and the receiver log only through their `debug()` (`src/debug.ts`), which production
builds compile away; oxlint refuses `console` anywhere else in them. The TV app uses `android.util.Log`
(tag `skoop`), and R8 strips it from release builds.

To look at all of it on the dev stack:

```sh
docker compose -f compose.dev.yml --profile otel up -d clickstack    # ClickStack UI on :8080
OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 bun run dev:stack
```

## Commits

`scope: what changed, as a sentence` — `web: header — All is Home; …`, `images: a title's poster is
fetched with its metadata`. Scopes are package names or `dev`, `db`, `init`, `docs`. One change
per commit; the message says what is true afterwards, not what was done.

## Releases

`packaging/release.sh [version]` builds four binaries (`linux`/`darwin` × `x64`/`arm64`) and
`SHA256SUMS` into `packages/cli/dist/release`, cross-compiled on whatever host runs it. The
`release` workflow runs the same script by hand (`workflow_dispatch`) and publishes nothing unless
`publish` is ticked, and then only a draft release and a private ghcr.io image. To test each channel
without publishing anything:

```sh
packaging/release.sh                                          # the tarballs; run a Linux one under debian:trixie-slim to check it
docker run -d -p 5000:5000 registry:2                         # a throwaway registry, then the multi-arch image against it:
docker buildx build --platform linux/amd64,linux/arm64 --push -t localhost:5000/skoop:dev .
```
