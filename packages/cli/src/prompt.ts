import { readdirSync, statSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, isAbsolute, join, normalize, resolve, sep } from "node:path";
import * as p from "@clack/prompts";
import { EXIT } from "./main";
import { err, fail, type Failure, fromSafe, ok, okAsync, type RA } from "@skoop/std/result";

// oxlint-disable-next-line typescript/no-unnecessary-type-conversion -- isTTY is undefined off a terminal, whatever its type says
export const isTty = () => Boolean(process.stdin.isTTY && process.stdout.isTTY);

// Exit 3: a decision is needed. The candidates go to the output so a script
// or agent can pick one and re-run with an explicit flag.
export const choice = (message: string, candidates: unknown[], json: boolean): Failure => ({
  scope: "usage",
  message: json
    ? JSON.stringify({ error: message, candidates }, null, 2)
    : `${message}\n${candidates.map((c) => `  ${typeof c === "string" ? c : JSON.stringify(c)}`).join("\n")}`,
  cause: EXIT.choice,
});

// clack's option shape depends on whether the value is a primitive; borrowing
// its own type keeps ours in step.
export type Opt<T> = Parameters<typeof p.select<T>>[0]["options"][number];

// clack resolves to its cancel symbol instead of rejecting.
const answered = <T>(v: T | symbol): v is T => !p.isCancel(v);

const answer = <T>(promise: Promise<T | symbol>): RA<T> =>
  fromSafe(promise).andThen((v) => (answered(v) ? ok(v) : err(fail("prompt", "cancelled"))));

export const pick = <T>(message: string, options: Opt<T>[], initialValue?: T): RA<T> =>
  answer(p.select<T>({ message, options, ...(initialValue === undefined ? {} : { initialValue }) }));

export const pickMany = <T>(message: string, options: Opt<T>[]): RA<T[]> =>
  answer(p.multiselect<T>({ message, options, required: true }));

export const confirm = (message: string, initialValue = true): RA<boolean> =>
  answer(p.confirm({ message, initialValue }));

// A timer on stderr while slow work runs, so a search across indexers does not
// look like a hang. Terminals only; cleared when the work settles either way.
export const spinning = <T>(message: string, work: () => RA<T>): RA<T> => {
  if (!isTty()) return work();
  const s = p.spinner({ indicator: "timer", output: process.stderr });
  s.start(message);
  return work()
    .andTee(() => s.clear())
    .orTee(() => s.clear());
};

export const text = (
  message: string,
  {
    validate,
    ...opts
  }: { placeholder?: string; initialValue?: string; validate?: (v: string) => string | undefined } = {},
): RA<string> => answer(p.text({ message, ...opts, validate: validate ? (v) => validate(v ?? "") : undefined }));

const isDir = (path: string) => {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
};

// Subdirectories matching what is typed so far, the typed path itself first
// when it is not one of them (so a new folder can be named and created).
// clack's own `path` prompt only picks existing directories.
const dirOptions = (raw: string): p.Option<string>[] => {
  if (!isAbsolute(raw)) return [];
  const typed = normalize(raw);
  const parent = typed.endsWith(sep) ? typed : dirname(typed);
  const children = (() => {
    try {
      return readdirSync(parent, { withFileTypes: true })
        .filter((d) => d.isDirectory() || (d.isSymbolicLink() && isDir(join(parent, d.name))))
        .map((d) => join(parent, d.name))
        .filter((path) => path.startsWith(typed.length > 1 && typed.endsWith(sep) ? typed.slice(0, -1) : typed))
        .toSorted();
    } catch {
      return [];
    }
  })();
  // Drops a trailing separator but keeps a root (`/`, `C:\`) whole.
  const clean = resolve(typed);
  const self = children.includes(clean) ? [] : [{ value: clean, hint: isDir(clean) ? "this folder" : "new folder" }];
  return isDir(clean)
    ? [...self, ...children.map((value) => ({ value }))]
    : [...children.map((value) => ({ value })), ...self];
};

// Tab-completes directories. A path that does not exist is created after a
// confirm, so the doctor pass at the end does not fail on it.
export const dir = (message: string, initialValue?: string): RA<string> =>
  answer(
    p.autocomplete<string>({
      message,
      initialUserInput: initialValue ?? "",
      placeholder: "/srv/media/…",
      maxItems: 6,
      completeOnTab: true,
      options() {
        return dirOptions(this.userInput);
      },
      filter: () => true,
      validate: (v) => (typeof v === "string" && isAbsolute(v) ? undefined : "absolute path please"),
    }),
  ).andThen((chosen) => {
    if (isDir(chosen)) return okAsync(chosen);
    p.log.warn(`${chosen} does not exist`);
    return confirm("Create it?", true).andThen((yes) =>
      yes ? fromSafe(mkdir(chosen, { recursive: true })).map(() => chosen) : dir(message, initialValue),
    );
  });

export const password = (message: string, validate?: (v: string) => string | undefined): RA<string> =>
  answer(p.password({ message, validate: validate ? (v) => validate(v ?? "") : undefined }));
