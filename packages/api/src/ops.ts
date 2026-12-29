import type { BunRequest } from "bun";
import { type AuthScope, type Op, type Ops, ops, parse } from "@skoop/contract";
import * as v from "valibot";
import type { Ctx } from "./api";
import type { Routes } from "./http";
import type { Caller } from "./oauth";
import { attempt, attemptAsync, lift, ok, okAsync, type R, type RA, ResultAsync } from "@skoop/std/result";

type Part<O, K extends "params" | "query" | "body"> = O extends { [P in K]: infer S extends v.GenericSchema }
  ? v.InferOutput<S>
  : undefined;
export type Input<O> = { params: Part<O, "params">; query: Part<O, "query">; body: Part<O, "body">; caller: Caller };
export type Handler<O extends Op> = (input: Input<O>) => RA<v.InferOutput<O["output"]>>;
// One handler per operation; api.ts checks none is missing.
export type Handlers = { [K in keyof Ops]: Handler<Ops[K]> };
// What the transports call a handler through. Method shorthand keeps the
// input bivariant, so every typed handler fits without an assertion; the
// input it gets has been through that operation's schemas.
type Loose = { fn(input: Input<unknown> | Record<keyof Input<unknown>, unknown>): RA<unknown> }["fn"];

// One page of a list operation's rows, and how many there are in all.
export const pageOf = <T>(rows: T[], { limit, offset }: { limit: number; offset: number }) => ({
  rows: rows.slice(offset, offset + limit),
  total: rows.length,
});

export const names = Object.keys(ops).filter((k): k is keyof Ops => k in ops);
export const handlerOf = (handlers: Handlers, name: keyof Ops): Loose => handlers[name];

// Parts the operation does not declare are dropped, not refused: a client
// may well send an empty body or an `access_token` in the query.
const part = (schema: v.GenericSchema | undefined, raw: unknown): R<unknown> =>
  schema === undefined ? ok(undefined) : parse("api", schema)(raw);
export const inputOf = (
  op: Op,
  raw: { params?: unknown; query?: unknown; body?: unknown },
  caller: Caller,
): R<Record<keyof Input<unknown>, unknown>> =>
  part(op.params, raw.params).andThen((params) =>
    part(op.query, raw.query).andThen((query) =>
      part(op.body, raw.body).map((body) => ({ params, query, body, caller })),
    ),
  );

// A path or query value is text; this reads it as what its field holds. A
// present flag (`?keepFiles`) is true. What does not read stays text, for
// the schema to refuse with its own message.
const kindOf = (s: unknown): unknown =>
  typeof s === "object" && s !== null && "type" in s ? ("wrapped" in s ? kindOf(s.wrapped) : s.type) : undefined;
const read = (kind: unknown, text: string): unknown => {
  // Number() alone would also take `0x1`, `1e2` and ` 5 `.
  if (kind === "number") return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text;
  if (kind === "boolean")
    return text === "" || text === "true" || text === "1" ? true : text === "false" || text === "0" ? false : text;
  return text;
};
export const fromText = (fields: Op["params"], raw: Record<string, string>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(raw).map(([k, text]) => [k, read(kindOf(fields?.entries[k]), text)]));

const decoded = (params: Record<string, string>): R<Record<string, string>> =>
  attempt("api", () => Object.fromEntries(Object.entries(params).map(([k, x]) => [k, decodeURIComponent(x)])));
const bodyOf = (op: Op, req: Request): RA<unknown> =>
  op.body === undefined ? okAsync(undefined) : attemptAsync("api", req.json());

const requestOf = (op: Op, req: BunRequest, caller: Caller) =>
  ResultAsync.combine([lift(decoded(req.params)), bodyOf(op, req)]).andThen(([params, body]) =>
    lift(
      inputOf(
        op,
        {
          params: fromText(op.params, params),
          query: fromText(op.query, Object.fromEntries(new URL(req.url, "http://localhost").searchParams)),
          body,
        },
        caller,
      ),
    ),
  );

// Starting a cast mints the TV a fresh media token, so it takes a session
// token, as the token exchange does: a media-only one must not renew itself.
const ALSO_NEEDS: Partial<Record<keyof Ops, AuthScope>> = { castLoad: "library:read" };

// The HTTP side: every operation a route under its scope, grouped by path.
// Bun's idle timeout counts a handler at work as idle, so any operation that
// waits on an indexer, a provider or a torrent client can lose its socket
// mid-answer; which ones do depends on those, not on the operation. It is
// lifted for every operation, once the caller is authenticated: the timer
// still guards sockets before that, and a handler's own I/O has its timeouts.
export const opRoutes = ({ guard, respond }: Pick<Ctx, "guard" | "respond">, handlers: Handlers): Routes =>
  names.reduce<Routes>((routes, name) => {
    const op: Op = ops[name];
    const handler = handlerOf(handlers, name);
    const methods = routes[op.path];
    const route = guard(op.scope, async (req: BunRequest, srv: Bun.Server<unknown>, caller) => {
      srv.timeout(req, 0);
      const input = await requestOf(op, req, caller);
      const run = () => respond(input.asyncAndThen(handler));
      // A body can be held back for as long as its sender likes, and they may have been
      // turned off or lost the role by the time it is all here.
      return op.body === undefined ? run() : guard(op.scope, run)(req, srv);
    });
    const also = ALSO_NEEDS[name];
    return {
      ...routes,
      [op.path]: {
        ...(typeof methods === "object" ? methods : {}),
        [op.method]: also ? guard(also, (req: BunRequest, srv: Bun.Server<unknown>) => route(req, srv)) : route,
      },
    };
  }, {});
