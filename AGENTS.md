# Working in this repo

Skoop is a Bun monorepo: `packages/core` (domain, adapters, planning), `api` (HTTP + OAuth),
`cli` (the `skoop` binary and daemon), `web` (React UI), `cast`, `subtitles`, `receiver`, `tv`
(Android). `README.md` explains what it does; this file is how to change it and prove the change.

## Verify against the real thing

Nothing ships on the strength of a unit test alone. Run the stack and use it.

```sh
bun run dev:stack          # ~50 s. Fake providers, throwaway home, seeded library, daemon + UI from source
# → prints: web http://localhost:5173 · daemon URL · SKOOP_HOME · sign in dev / dev-password · a CLI line
bun run dev:docker         # same stack on the image's Debian + ffmpeg; PORT= to move it
```

Daemon (`bun --watch`) and UI (HMR) reload on edit. Everything under `SKOOP_HOME` is disposable;
Ctrl-C tears it all down. No real provider is reached: `SKOOP_E2E_UPSTREAM` points every
outbound call at one fake (`e2e/harness.ts`), including poster fetches.

Drive it as a user would — a browser for the UI (log in as `dev`, look at 1280 / 640 / 390 wide),
`curl` or the printed CLI line for the daemon. The CLI line carries the right `SKOOP_HOME` and
`SKOOP_E2E_UPSTREAM`; without them you talk to your real install.

What the seeded library contains, and why each item is there:

| Title | State it exercises |
| --- | --- |
| Harbor Lights, Paper Moons, Sixteen Below, Last Train to Vellmar, A Winter in Halden | downloaded, indexed, playable (2 s test pattern) |
| Orbital Decay | download stalled at 0% forever — activity tray, "downloading" card |
| Quiet Signal S01 | 3 episodes on disk, E04 unaired, followed |
| The Long Meridian S01 | 3 episodes on disk, E04 unaired, not followed |
| The Cartographer's Daughter, Bramble Street | in the fake catalogue only — what Add finds |
| Northern Lights (2010) and (2019) | same title twice — the disambiguation path |

All fictional. Ids `tt0000001`–`tt0000012` sit below any real IMDb id. Add to `EXTRAS` in
`e2e/harness.ts` when a state is missing; existing tests name only `MOVIE`, `SHOW`, `TWINS`.

## Before a commit

```sh
bun run check              # oxlint + oxfmt --check + tsc for every package + unit tests
bun run e2e                # builds, then the binary against the fakes; what CI runs
```

`e2e` tests the **built** binary — a green run says nothing about uncommitted source unless it
rebuilt. `dev:stack` is source; `e2e` is the artefact. Don't confuse the two.

## Conventions the linter enforces, and some it can't

- Failures are values: `return err(...)`, or wrap in `attempt(...)` / `attemptAsync(...)`. `throw`
  is a lint error (`lint/no-throw.js`). `neverthrow` Result types throughout `core` and `api`.
- No type assertions, no `!`, no `any`, no param reassignment. `const` only.
- Outbound HTTP goes through `adapters/http.ts` (`request`, `getJson`, `getText`) or, for images,
  `adapters/images.ts`. That is what makes the fakes work; a bare `fetch` in an adapter reaches the
  internet from tests.
- Comments say why, not what. Tests are named for the behaviour, not the function.
- Commits: `scope: what changed, as a sentence` — `web: header — All is Home; …`,
  `images: a title's poster is fetched with its metadata`. Scopes are package names or `dev`,
  `db`, `init`, `tv`.

## Layout worth knowing

- `packages/core/src/plan/` decides what to download (wants → releases → picks); `flow/` runs it.
- `packages/core/src/vocabulary/` parses and matches release names; most title-matching bugs land here.
- `packages/web/src/routes.ts` is the URL scheme; `keys.ts` is the single table of shortcuts.
- `e2e/harness.ts` is the only place fake upstreams are defined; `e2e/dev.ts` seeds the dev library from it.
- `packaging/` is release-only; `plans/` is design notes, not spec.
