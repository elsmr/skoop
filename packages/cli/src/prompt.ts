import * as p from "@clack/prompts";
import { err, fail, type Failure, fromSafe, ok, type RA } from "@skoop/core";
import { EXIT } from "./main";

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

export const pick = <T>(message: string, options: Opt<T>[]): RA<T> => answer(p.select<T>({ message, options }));

export const pickMany = <T>(message: string, options: Opt<T>[]): RA<T[]> =>
  answer(p.multiselect<T>({ message, options, required: true }));

export const confirm = (message: string, initialValue = true): RA<boolean> =>
  answer(p.confirm({ message, initialValue }));

export const text = (
  message: string,
  {
    validate,
    ...opts
  }: { placeholder?: string; initialValue?: string; validate?: (v: string) => string | undefined } = {},
): RA<string> => answer(p.text({ message, ...opts, validate: validate ? (v) => validate(v ?? "") : undefined }));

export const password = (message: string, validate?: (v: string) => string | undefined): RA<string> =>
  answer(p.password({ message, validate: validate ? (v) => validate(v ?? "") : undefined }));
