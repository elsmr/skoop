# Working in this repo

`README.md` is what it does, `CONTRIBUTING.md` is how it is built. This file is the part an
agent needs first: how to prove a change, and how to share the machine with other agents.

## Verify

Match the proof to the change:

- **Pure logic** — `vocabulary/`, `plan/`, a db query, a parser, a small fix with a unit test
  beside it: the unit test and `bun run check:affected` are enough.
- **Anything a person or another process sees** — HTTP routes, CLI output, the UI, downloads,
  casting, the TV: run the stack and use it as a user would, then `bun run e2e:affected`.

Run only what your change affects. CI runs the full `check` and `e2e`; don't run them locally
unless asked.

```sh
bun run check:affected [base]   # oxlint/oxfmt/tokens:check on changed files, tsc for changed packages and dependents, unit tests importing them
bun run e2e:affected [base]     # only the e2e files the change reaches, and an affected package's test:affected (packages/ui: Storybook)
bun run e2e e2e/web.test.ts -t claim   # one e2e file or test
```

`base` defaults to `git merge-base origin/main HEAD`; changed means committed since it, staged,
unstaged and untracked. Each step prints what ran and why; nothing affected says so and exits 0.

```sh
bun run dev:stack          # ~5 s. Fake providers, throwaway home, seeded library, daemon + UI from source
bun run dev:stack --otel   # the same, exporting to ClickStack (started if needed; ~20 s cold)
bun run dev:stack --lan    # the daemon on every interface, for a TV on the network
bun run dev:docker         # the stack on the image's Debian + ffmpeg; PORT= to move it
```

The banner prints the web and daemon URLs, the users (`dev` / `dev-password` owner, `guest` /
`guest-password` viewer), where a TV connects, `SKOOP_HOME`, the log's `tail -f` and a CLI line.
Ports are per worktree (`.dev/slot`): 5173 and 5701 in the first, +10 for each worktree after.
A TV that asks to sign in is approved as `dev` without anyone typing its code. "Sign in with Halden ID"
goes to a fake OpenID provider (`packages/core/src/fakeoidc.ts`) whose page asks who to be and in which groups
(`admins` owner, `crew` manager, `family` viewer, none refused), or lets you decline. The banner has the address
of its page to sign people out there, and the address and token with which a provider sends people over SCIM.

Daemon (`bun --watch`) and UI (HMR) reload on edit; `SKOOP_DAEMON__LOG_LEVEL=debug` shows every
decision. For traces, see "Logs, traces and metrics" in `CONTRIBUTING.md`. Everything under
`SKOOP_HOME` is disposable; Ctrl-C tears it all down and deletes it. No real provider is reached: `SKOOP_E2E_UPSTREAM` points every
outbound call at one fake (`e2e/harness.ts`), including poster fetches.

Drive it as a user would — a browser for the UI (log in as `dev`, look at 1280 / 640 / 390 wide),
`curl` or the printed CLI line for the daemon. The CLI line carries the right `SKOOP_HOME` and
`SKOOP_E2E_UPSTREAM`; without them you talk to your real install.

What the seeded library contains, and why each item is there:

| Title                                                                                | State it exercises                                                                                                                    |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| Harbor Lights, Paper Moons, Sixteen Below, Last Train to Vellmar, A Winter in Halden | downloaded, indexed, playable (2 s test pattern); `dev` is 42% into Harbor Lights                                                     |
| The Long Night Before the Last Lighthouse Keeper Left Halden                         | downloaded; a title too long for any card — the caption's marquee                                                                     |
| Orbital Decay                                                                        | download stalled at 0% forever — activity tray, "downloading" card                                                                    |
| Quiet Signal S01                                                                     | 3 episodes of 12 min (clock in picture, intro, credits, 3 audio, 3 subtitle tracks), E04 unaired, followed; `dev` has watched E01–E02 |
| The Long Meridian S01                                                                | 3 episodes on disk, E04 unaired, not followed                                                                                         |
| Tidewater Hollow S01                                                                 | one season pack downloading forever: E01–E03 complete, E04 from a throttled peer for ~3 min (plays while it downloads), E05–E06 at 0% |
| The Cartographer's Daughter                                                          | in the fake catalogue only — what Add finds                                                                                           |
| Bramble Street                                                                       | in the fake catalogue only, with an S01 pack whose E01 comes from the throttled peer — what Play now in Add starts                    |
| Northern Lights (2010) and (2019)                                                    | same title twice — the disambiguation path                                                                                            |
| Glass Orchard (2016) and (1987), Saltmarsh S01                                       | untagged release folders in the library roots (a sample, an nfo): what organize matches; the movie's has no year, so it needs a pick  |

Every title also gets an English subtitle from the fake SubDL (`/subtitle/<imdb>.EN.srt`, one cue
naming itself); Tidewater's episodes get theirs while still downloading, staged in `$SKOOP_HOME/staging`.

All fictional. Ids `tt0000001`–`tt0000017` sit below any real IMDb id. Add to `EXTRAS` in
`e2e/harness.ts` when a state is missing; existing tests name only `MOVIE`, `SHOW`, `TWINS`.

## Next to other agents

- One worktree and branch per agent; the main checkout is the owner's.
  `git worktree add ../skoop-<topic> -b <topic> && cd ../skoop-<topic> && bun install && bun run build:rqbit`
  takes a second, plus a few minutes of cargo the first time.
- Stop your stack with Ctrl-C or `kill <its pid>`. Never `pkill -f e2e/dev.ts`: that stops every
  worktree's.
- ClickStack is shared; your stack's data carries `skoop.worktree=<directory name>`.
- There is one TV. Drive it only while your stack holds `$(git rev-parse --git-common-dir)/skoop-tv.lock`;
  the banner says who does.

## Before a commit

```sh
bun run check:affected     # always
bun run e2e:affected       # when the change reaches the binary; it skips itself when it doesn't
```

`packages/tv` is Kotlin, which none of that sees: `check:affected` prints the line when it changed,
`cd packages/tv && ./gradlew ktfmtCheck lintDebug` (`ktfmtFormat` to fix). Same JDK/SDK setup as
`packages/tv/run.sh`.

`e2e` tests the **built** binary — a green run says nothing about uncommitted source unless it
rebuilt. `dev:stack` is source; `e2e` is the artefact. Don't confuse the two.

## Conventions

`CONTRIBUTING.md` has the architecture, the layer rules and the commit format; read it once.
The ones that bite agents most:

- Failures are values: `return err(...)`, or wrap in `attempt(...)` / `attemptAsync(...)`. `throw`
  is a lint error. No type assertions, no `!`, no `any`, no param reassignment.
- Outbound HTTP goes through `adapters/http.ts` or `adapters/images.ts`. A bare `fetch` in an
  adapter bypasses the fakes and reaches the internet from `dev:stack` and `e2e`.
- Comments say why, not what. Tests are named for the behaviour.
- Commits: `scope: what changed, as a sentence`; scopes are package names or `dev`, `db`, `docs`.
- A PR that should ship carries a changeset (`bunx changeset`, each component it changes:
  `skoop`, `@skoop/web`, `@skoop/desktop`, `@skoop/tv`); it waits on main until the owner runs the `release` workflow.
  See "Releases" in `CONTRIBUTING.md`.

## Where things are

- `packages/core/src/plan/` decides what to download (wants → releases → picks); `flow/` runs it.
- `packages/core/src/vocabulary/` parses and matches release names; most title-matching bugs land here.
- `packages/web/src/routes.ts` is the URL scheme; `keys.ts` is the single table of shortcuts.
- `e2e/harness.ts` is the only place fake upstreams are defined; `e2e/dev.ts` seeds the dev library from it.
- `packages/tv` is the Android TV app; `.agents/skills/tv-on-hardware/SKILL.md` is how it is proved on a real box.
