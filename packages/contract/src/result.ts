import { err, ok, okAsync, Result, ResultAsync } from "neverthrow";
import * as v from "valibot";
import { parseJson } from "./json";

export { err, errAsync, ok, okAsync, Result, ResultAsync, safeTry } from "neverthrow";

// `code` names a failure a client may word itself; `params` are its blanks.
export type Failure = {
  scope: string;
  message: string;
  code?: string;
  params?: Record<string, string | number>;
  cause?: unknown;
};

export const failure =
  (scope: string) =>
  (cause: unknown): Failure => ({
    scope,
    message: cause instanceof Error ? cause.message : String(cause),
    cause,
  });

export const fail = (scope: string, message: string, cause?: unknown): Failure => ({ scope, message, cause });

// A request the caller has to change: the API answers it with a 400.
export const invalid = (message: string, code?: string, params?: Record<string, string | number>): Failure => ({
  ...fail("invalid", message),
  ...(code ? { code, params } : {}),
});

export type R<T> = Result<T, Failure>;
export type RA<T> = ResultAsync<T, Failure>;

export const attempt = <T>(scope: string, fn: () => T): R<T> => Result.fromThrowable(fn, failure(scope))();

export const attemptAsync = <T>(scope: string, p: Promise<T>): RA<T> => ResultAsync.fromPromise(p, failure(scope));

// Trust boundary: anything that arrived as bytes (HTTP body, sqlite row,
// TOML, JSON column) goes through a schema before it gets a type.
export const parse =
  <T>(scope: string, schema: v.GenericSchema<unknown, T>) =>
  (input: unknown): R<T> => {
    const r = v.safeParse(schema, input);
    return r.success
      ? ok(r.output)
      : err(fail(scope, r.issues.map((i) => `${v.getDotPath(i) ?? "(root)"}: ${i.message}`).join("; "), r.issues));
  };

export const parseJsonWith = <T>(scope: string, schema: v.GenericSchema<unknown, T>, text: string): R<T> => {
  const r = parseJson(text);
  return r.ok ? parse(scope, schema)(r.data) : err(fail(scope, r.error));
};

export const describe = (f: Failure) => `${f.scope}: ${f.message}`;

export const fromSafe = <T>(p: Promise<T>): RA<T> => ResultAsync.fromSafePromise(p);

// Fan-out where one failing source must not fail the whole: keeps successes,
// hands failures to `onFail` (logging, event) and moves on.
export const settle = <T>(rs: RA<T>[], onFail: (f: Failure) => void = () => {}): RA<T[]> =>
  fromSafe(
    Promise.all(
      rs.map((r) =>
        r.match(
          (value) => [value],
          (f) => (onFail(f), []),
        ),
      ),
    ),
  ).map((xs) => xs.flat());

// Sequential counterpart of `settle`: one at a time, first failure stops the rest.
export const traverse = <T, U>(xs: T[], f: (x: T, i: number) => RA<U>): RA<U[]> =>
  xs.reduce<RA<U[]>>((acc, x, i) => acc.andThen((done) => f(x, i).map((u) => [...done, u])), okAsync([]));

// `traverse` with up to `n` in flight. Results keep input order; a shared
// iterator is the work queue, so each worker just pulls the next index.
export const pool = <T, U>(xs: T[], n: number, f: (x: T, i: number) => RA<U>): RA<U[]> => {
  const queue = xs.entries();
  const results: U[] = [];
  const worker = (): RA<void> => {
    const next = queue.next();
    if (next.done) return okAsync(undefined);
    const [i, x] = next.value;
    return f(x, i).andThen((u) => {
      results[i] = u;
      return worker();
    });
  };
  return ResultAsync.combine(Array.from({ length: Math.min(n, xs.length) }, worker)).map(() => results);
};

// `run` never overlaps itself: a call during a run joins one follow-up run
// (shared by everyone who asks before it starts), so nothing a caller saw is
// lost and nothing is done twice at once.
export const coalesce = <T>(run: () => RA<T>): (() => RA<T>) => {
  const state: { running?: Promise<R<T>>; next?: Promise<R<T>> } = {};
  const start = (): Promise<R<T>> => {
    const p = Promise.resolve(run());
    state.running = p.finally(() => {
      state.running = undefined;
    });
    return p;
  };
  const followUp = () => {
    state.next = undefined;
    return start();
  };
  return () => {
    const p = state.next ?? (state.running ? (state.next = state.running.then(followUp, followUp)) : start());
    return fromSafe(p).andThen((r) => r);
  };
};

// Calls sharing a key run one after another, each once the previous has
// settled; different keys do not wait for each other.
export const serialize = <K>() => {
  const tails = new Map<K, Promise<unknown>>();
  return <T>(key: K, run: () => RA<T>): RA<T> => {
    const p: Promise<R<T>> = (tails.get(key) ?? Promise.resolve()).then(() => run());
    const tail: Promise<void> = p.then(
      () => undefined,
      () => undefined,
    );
    tails.set(key, tail);
    void tail.then(() => tails.get(key) === tail && tails.delete(key));
    return fromSafe(p).andThen((r) => r);
  };
};

export const lift = <T>(r: R<T>): RA<T> => r.asyncAndThen((value) => okAsync(value));

export const present = <T>(xs: (T | undefined)[]) => xs.filter((x): x is T => x !== undefined);
