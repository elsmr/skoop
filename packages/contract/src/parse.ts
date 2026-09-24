import * as v from "valibot";
import { err, fail, type Failure, ok, parseJson, type R } from "@skoop/std/result";

// A request the caller has to change: the API answers it with a 400.
export const invalid = (message: string, code?: string, params?: Record<string, string | number>): Failure => ({
  ...fail("invalid", message),
  ...(code ? { code, params } : {}),
});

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

export const parseJsonWith = <T>(scope: string, schema: v.GenericSchema<unknown, T>, text: string): R<T> =>
  parseJson(text, scope).andThen(parse(scope, schema));
