import { timingSafeEqual } from "node:crypto";
import {
  addScimGroup,
  addScimUser,
  type Config,
  type Db,
  type Fields,
  getScimGroup,
  getScimUser,
  listScimGroups,
  listScimUsers,
  log,
  printable,
  redact,
  removeScimGroup,
  removeScimUser,
  replaceScimGroup,
  replaceScimUser,
  type ScimChange,
  type ScimGroup,
  scimRoleOf,
  type ScimUser,
  settleScim,
  TOKEN_NOTICE_DAYS,
  tokenDaysLeft,
} from "@skoop/core";
import { attempt, err, type Failure, fail, ok, parseJson, type Result } from "@skoop/std/result";
import * as v from "valibot";
import { bodyWithin, failures, type Handler, urlOf } from "./http";
import { addressOf, failureWindow, signsInAt } from "./oauth";
import { configAt, MAX_RESULTS, resourceTypesAt, schemasAt, URN } from "./scimschemas";

// SCIM 2.0 (RFC 7643, 7644) for the provider in auth.oidc: it makes people here, turns
// them off and takes them back, and with groups set in auth.scim it gives them their
// role. What it can see and change is only what it has sent itself.

const BASE = "/scim/v2";
const BODY_BYTES = 1024 * 1024;
const TEXT_MAX = 1000;
// OpenID Connect Core §2: no `sub`, which this is, is longer.
const EXTERNAL_ID_MAX = 255;
const WRONG_TOKENS = 30;
const WINDOW_MS = 15 * 60_000;
const ADDRESSES = 10_000;
const DAY_MS = 24 * 60 * 60_000;

// A refusal as SCIM words it (RFC 7644 §3.12).
type Refusal = { status: number; detail: string; scimType?: string; headers?: Record<string, string>; from?: Failure };
type Answer = { status: number; body?: unknown; headers?: Record<string, string> };
type Out = Result<Answer, Refusal>;
const no = (status: number, detail: string, scimType?: string, headers?: Record<string, string>) =>
  err<never, Refusal>({ status, detail, scimType, headers });
const SCIM_TYPES = new Set(["invalidValue", "mutability"]);
const refusalOf = (f: Failure): Refusal =>
  f.scope === "not-found"
    ? { status: 404, detail: f.message }
    : f.code === "uniqueness"
      ? { status: 409, detail: f.message, scimType: f.code }
      : f.code === "last_owner"
        ? { status: 403, detail: f.message }
        : f.code && SCIM_TYPES.has(f.code)
          ? { status: 400, detail: f.message, scimType: f.code }
          : { status: 500, detail: "this could not be stored", from: f };

const JSON_TYPE = "application/scim+json";
const respond = (req: Request, { status, body, headers }: Answer): Response => {
  const accept = req.headers.get("accept") ?? "";
  const type = accept.includes("application/json") && !accept.includes(JSON_TYPE) ? "application/json" : JSON_TYPE;
  return new Response(body === undefined ? null : JSON.stringify(body), {
    status,
    headers: {
      "Cache-Control": "no-store",
      ...(body === undefined ? {} : { "Content-Type": type }),
      ...headers,
    },
  });
};
const refuse = (req: Request, { status, detail, scimType, headers, from }: Refusal): Response => {
  const body = { schemas: [URN.error], status: String(status), ...(scimType ? { scimType } : {}), detail };
  const res = respond(req, { status, body, headers });
  if (from) failures.set(res, from);
  return res;
};

// ---- what a request says -------------------------------------------------------

const Attributes = v.record(v.string(), v.unknown());
const isObject = (x: unknown): x is Record<string, unknown> => v.is(Attributes, x) && !Array.isArray(x);
// Attribute names have no case (RFC 7643 §2.1), and null and [] are the same as nothing (§2.5).
const plain = (x: Record<string, unknown>): Record<string, unknown> | undefined => {
  const keys = Object.keys(x).map((k) => k.toLowerCase());
  return new Set(keys).size < keys.length
    ? undefined
    : Object.fromEntries(
        Object.entries(x)
          .filter(([, value]) => value !== null && !(Array.isArray(value) && value.length === 0))
          .map(([k, value]) => [k.toLowerCase(), value]),
      );
};
const text = (what: string, max: number) =>
  v.pipe(
    v.string(`${what} must be a string`),
    v.check((s) => s.trim() !== "", `${what} must not be empty`),
    v.maxLength(max, `${what} may be ${max} characters at most`),
    v.regex(/^\P{Cc}*$/u, `${what} may not hold control characters`),
  );
const externalId = v.optional(text("externalId", EXTERNAL_ID_MAX));
const UserBody = v.object({
  username: v.optional(text("userName", TEXT_MAX)),
  externalid: externalId,
  active: v.optional(v.boolean("active must be true or false")),
});
const Member = v.pipe(
  v.custom<Record<string, unknown>>(isObject, "each of members must be an object"),
  v.transform(plain),
  v.object(
    {
      value: v.pipe(
        v.string("each of members needs a value, the id of a user"),
        v.nonEmpty("a member's value is empty"),
      ),
      type: v.optional(
        v.pipe(
          v.string("a member's type must be a string"),
          v.check((s) => s.toLowerCase() === "user", "only users can be members"),
        ),
      ),
    },
    "each of members needs a value, the id of a user",
  ),
);
const GroupBody = v.object({
  displayname: v.optional(text("displayName", TEXT_MAX)),
  externalid: externalId,
  members: v.optional(v.array(Member, "members must be a list"), []),
});
const invalidValue = (detail: string) => no(400, detail, "invalidValue");
const bodyOf = async <T>(req: Request, schema: v.GenericSchema<unknown, T>): Promise<Result<T, Refusal>> => {
  const syntax = (detail: string) => no(400, detail, "invalidSyntax");
  const bytes = await bodyWithin(req, BODY_BYTES);
  if (!bytes) return no(413, `a body may be ${BODY_BYTES} bytes at most`);
  const parsed = attempt("scim", () => new TextDecoder("utf-8", { fatal: true }).decode(bytes))
    .andThen((raw) => parseJson(raw))
    .unwrapOr(undefined);
  if (!isObject(parsed)) return syntax("expected a JSON object in UTF-8");
  const body = plain(parsed);
  if (!body) return syntax("an attribute is given twice");
  const checked = v.safeParse(schema, body);
  return checked.success ? ok(checked.output) : invalidValue(checked.issues[0].message);
};

// `userName`, or with its schema before it (RFC 7644 §3.10), in lower case.
const nameIn = (raw: string, schema: string): string => {
  const name = raw.trim().toLowerCase();
  const prefix = `${schema.toLowerCase()}:`;
  return name.startsWith(prefix) ? name.slice(prefix.length) : name;
};
type Shape = (resource: Record<string, unknown>) => Record<string, unknown>;
// Which attributes to answer with (RFC 7644 §3.9). `id` and `schemas` always.
const ALWAYS = new Set(["id", "schemas"]);
const shapeOf = (q: URLSearchParams, schema: string): Result<Shape, Refusal> => {
  const listed = (param: string) => {
    const names = q
      .getAll(param)
      .flatMap((s) => s.split(","))
      .map((s) => nameIn(s, schema))
      .filter(Boolean);
    return names.length ? new Set(names) : undefined;
  };
  const [only, without] = [listed("attributes"), listed("excludedAttributes")];
  if (only && without) return invalidValue("attributes and excludedAttributes cannot go together");
  const kept = (path: string) => (only ? only.has(path) : !without?.has(path));
  const inside = (name: string, value: unknown): unknown =>
    Array.isArray(value)
      ? value.map((x: unknown) => inside(name, x))
      : isObject(value)
        ? Object.fromEntries(Object.entries(value).filter(([k]) => kept(`${name}.${k.toLowerCase()}`)))
        : value;
  return ok((resource) =>
    Object.fromEntries(
      Object.entries(resource).flatMap(([key, value]): [string, unknown][] => {
        const name = key.toLowerCase();
        if (ALWAYS.has(name)) return [[key, value]];
        if (only?.has(name)) return [[key, value]];
        const named = only && [...only].some((path) => path.startsWith(`${name}.`));
        if (only ? !named : without?.has(name)) return [];
        return [[key, inside(name, value)]];
      }),
    ),
  );
};

// `userName eq "elias"`, the one form there is here.
const FILTER = /^ *([\w$.:-]+) +eq +("(?:[^"\\]|\\.)*") *$/i;
const filterOf = <K extends string>(
  q: URLSearchParams,
  schema: string,
  names: readonly K[],
): Result<{ by: K; value: string } | undefined, Refusal> => {
  const given = q.getAll("filter");
  const [filter] = given;
  if (filter === undefined) return ok(undefined);
  const [, name = "", quoted = ""] = (given.length === 1 && FILTER.exec(filter)) || [];
  const by = names.find((k) => k.toLowerCase() === nameIn(name, schema));
  const value = parseJson(quoted).unwrapOr(undefined);
  return by && typeof value === "string"
    ? ok({ by, value })
    : no(400, `only ${names.map((k) => `${k} eq "…"`).join(" and ")} can be filtered by`, "invalidFilter");
};
type Page = { startIndex: number; count: number };
const pageOf = (q: URLSearchParams): Result<Page, Refusal> => {
  const [start, wanted] = [q.get("startIndex") ?? "1", q.get("count") ?? String(MAX_RESULTS)];
  if (![start, wanted].every((n) => /^[+-]?\d+$/.test(n))) return invalidValue("startIndex and count must be integers");
  return ok({
    startIndex: Math.min(Math.max(Number(start), 1), 2 ** 31),
    count: Math.min(Math.max(Number(wanted), 0), MAX_RESULTS),
  });
};
const listOf = (resources: unknown[], total = resources.length, startIndex = 1): Answer => ({
  status: 200,
  body: {
    schemas: [URN.list],
    totalResults: total,
    startIndex,
    itemsPerPage: resources.length,
    Resources: resources,
  },
});

// ---- the resources -------------------------------------------------------------

const metaOf = (resourceType: string, location: string, row: ScimUser | ScimGroup) => ({
  resourceType,
  created: row.created.toString(),
  lastModified: row.modified.toString(),
  location,
});
const userAt = (base: string, u: ScimUser) => ({
  schemas: [URN.user],
  id: u.id,
  ...(u.externalId === null ? {} : { externalId: u.externalId }),
  userName: u.userName,
  active: u.active,
  meta: metaOf("User", `${base}/Users/${u.id}`, u),
});
const groupAt = (base: string, g: ScimGroup) => ({
  schemas: [URN.group],
  id: g.id,
  ...(g.externalId === null ? {} : { externalId: g.externalId }),
  displayName: g.displayName,
  members: g.members.map((value) => ({ value, $ref: `${base}/Users/${value}`, type: "User" })),
  meta: metaOf("Group", `${base}/Groups/${g.id}`, g),
});

// One kind of resource, as the endpoints below need it: `read`, `add` and the rest
// answer with it as it goes on the wire.
type Wire = Record<string, unknown> & { meta: { location: string } };
type Kind = {
  schema: string;
  list: (q: URLSearchParams, page: Page) => Result<{ rows: Wire[]; total: number }, Refusal>;
  read: (id: string) => Result<Wire, Refusal>;
  add: (req: Request) => Promise<Result<Wire, Refusal>>;
  replace: (id: string, req: Request) => Promise<Result<Wire, Refusal>>;
  remove: (id: string) => Result<void, Refusal>;
};

export const scim = ({ db, config, at }: { db: Db; config: Config; at: (req: Request) => string | undefined }) => {
  const { oidc, scim: own } = config.auth;
  const nothing = no(404, "SCIM is not set up here");
  if (!oidc || !own) return { routes: routesOf(async (req) => nothing.match(respondTo(req), (r) => refuse(req, r))) };

  const { issuer } = oidc;
  const roleOf = scimRoleOf(config);
  const via = { issuer, via: "scim" };
  redact(own.token);
  const digest = (raw: string) => new Bun.CryptoHasher("sha256").update(raw).digest();
  const expected = digest(own.token);
  if (own.allow_http)
    log.warn(
      "auth.scim.allow_http is on: anyone on the network can read the provider's token on plain http and use it",
    );

  if (!config.daemon.origins)
    log.warn("auth.scim without daemon.origins: a proxy in front can hide that the token came over plain http");

  // ---- log ----

  // `quiet`: nothing has changed, so what is as it was is not worth a line.
  const told = (changes: ScimChange[], more: Fields = {}, quiet = false) => {
    for (const c of changes) {
      const who = { "user.name": c.user, ...via, ...more };
      if (c.what === "made") log.info("user made", who);
      else if (c.what === "taken over") log.info("user taken over by the provider", who);
      else if (c.what === "changed") log.info("user changed at the provider", who);
      else if (c.what === "taken out") log.info("user removed at the provider; turned off here", who);
      else if (c.what === "turned") log.info(`turned ${c.to}`, { ...who, by: c.by });
      else if (c.what === "role") log.info("role changed", { ...who, from: c.from, to: c.to });
      else log[quiet ? "debug" : "warn"]("last owner kept", { ...who, role: "their groups give less" });
    }
  };
  const warned = { at: 0 };
  const watchToken = () => {
    const left = tokenDaysLeft(own.token_expires);
    if (left > TOKEN_NOTICE_DAYS || Date.now() - warned.at < DAY_MS) return;
    warned.at = Date.now();
    const last_day = own.token_expires.toString();
    if (left < 0)
      log.warn("auth.scim.token has expired: people removed at the provider stay here until there is a new one", {
        last_day,
      });
    else log.warn("auth.scim.token expires soon; after that, people removed at the provider stay here", { last_day });
  };
  watchToken();
  // Which groups give what may have changed since they were sent.
  settleScim(db, issuer, roleOf).match(told, (f) => log.failure(f, "error"));

  // ---- who asks ----

  const wrongTokens = failureWindow(WRONG_TOKENS, WINDOW_MS, ADDRESSES);
  const challenge = (error?: string, why?: string) => ({
    "WWW-Authenticate": `Bearer realm="skoop-scim"${error ? `, error="${error}", error_description="${why}"` : ""}`,
  });
  // Good for nothing but this, so nothing else here looks at it; and no token of
  // Skoop's own is any good here.
  const admitted = (req: Request, address: string): Result<void, Refusal> => {
    const header = req.headers.get("authorization");
    const [, given] = /^bearer(?: +(.*))?$/i.exec(header?.trim() ?? "") ?? [];
    const bearer = /^bearer\b/i.test(header?.trim() ?? "");
    if (!bearer) return no(401, "a bearer token is needed", undefined, challenge());
    if (!given)
      return no(400, "no token after Bearer", undefined, challenge("invalid_request", "no token after Bearer"));
    if (timingSafeEqual(digest(given), expected)) {
      watchToken();
      if (tokenDaysLeft(own.token_expires) >= 0) return ok(undefined);
      return no(401, "the token has expired", undefined, challenge("invalid_token", "the token has expired"));
    }
    const wait = wrongTokens.retryAfter(address);
    if (wait !== undefined)
      return no(429, "too many wrong tokens; try again later", undefined, { "Retry-After": String(wait) });
    wrongTokens.fail(address);
    log.warn("scim refused", { why: "wrong token", address });
    return no(401, "wrong token", undefined, challenge("invalid_token", "wrong token"));
  };
  const plainHttp = failureWindow(1, WINDOW_MS, ADDRESSES);
  const insecure = (req: Request, origin: string, address: string) => {
    if (plainHttp.retryAfter(address) === undefined) {
      plainHttp.fail(address);
      log.warn("scim refused", {
        why: `${origin} is not https; behind a proxy that is, list its address in daemon.origins`,
        ...(req.headers.has("authorization") ? { replace: "the token was sent in clear: put a new one in" } : {}),
        address,
      });
    }
    return no(403, `${origin} is not https. Behind a proxy that is, list its address in daemon.origins.`);
  };

  // ---- people and groups ----

  const users = (base: string): Kind => {
    const out = (u: ScimUser): Wire => userAt(base, u);
    const input = (req: Request) =>
      bodyOf(req, UserBody).then((r) =>
        r.andThen(({ username, externalid, active }) =>
          username === undefined
            ? invalidValue("userName is required")
            : ok({ userName: username, externalId: externalid, active }),
        ),
      );
    return {
      schema: URN.user,
      list: (q, { startIndex, count }) =>
        filterOf(q, URN.user, ["userName", "externalId"]).andThen((f) =>
          listScimUsers(db, issuer, { ...(f && { [f.by]: f.value }), offset: startIndex - 1, limit: count })
            .map(({ rows, total }) => ({ rows: rows.map(out), total }))
            .mapErr(refusalOf),
        ),
      read: (id) => getScimUser(db, issuer, id).map(out).mapErr(refusalOf),
      add: async (req) =>
        (await input(req)).andThen((given) =>
          addScimUser(db, issuer, given, roleOf)
            .map(({ row, changes }) => {
              told(changes, { scim_id: row.id });
              return out(row);
            })
            .mapErr(refusalOf),
        ),
      replace: async (id, req) =>
        (await input(req)).andThen((given) =>
          replaceScimUser(db, issuer, id, given, roleOf)
            .map(({ row, changed, changes }) => {
              told(changes, { scim_id: id }, !changed);
              return out(row);
            })
            .mapErr(refusalOf),
        ),
      remove: (id) =>
        removeScimUser(db, issuer, id)
          .map((changes) => told(changes, { scim_id: id }))
          .mapErr(refusalOf),
    };
  };
  const groups = (base: string): Kind => {
    const out = (g: ScimGroup): Wire => groupAt(base, g);
    const input = (req: Request) =>
      bodyOf(req, GroupBody).then((r) =>
        r.andThen(({ displayname, externalid, members }) =>
          displayname === undefined
            ? invalidValue("displayName is required")
            : ok({ displayName: displayname, externalId: externalid, members: members.map((m) => m.value) }),
        ),
      );
    const said = (what: string, g: { displayName: string; members?: string[] }) =>
      log.info(what, { group: printable(g.displayName) ?? "", members: g.members?.length, ...via });
    return {
      schema: URN.group,
      list: (q, { startIndex, count }) =>
        filterOf(q, URN.group, ["displayName", "externalId"]).andThen((f) =>
          listScimGroups(db, issuer, { ...(f && { [f.by]: f.value }), offset: startIndex - 1, limit: count })
            .map(({ rows, total }) => ({ rows: rows.map(out), total }))
            .mapErr(refusalOf),
        ),
      read: (id) => getScimGroup(db, issuer, id).map(out).mapErr(refusalOf),
      add: async (req) =>
        (await input(req)).andThen((given) =>
          addScimGroup(db, issuer, given, roleOf)
            .map(({ row, changes }) => {
              said("group made", row);
              told(changes);
              return out(row);
            })
            .mapErr(refusalOf),
        ),
      replace: async (id, req) =>
        (await input(req)).andThen((given) =>
          replaceScimGroup(db, issuer, id, given, roleOf)
            .map(({ row, changed, changes }) => {
              if (changed) said("group changed", row);
              told(changes);
              return out(row);
            })
            .mapErr(refusalOf),
        ),
      remove: (id) =>
        removeScimGroup(db, issuer, id, roleOf)
          .map(({ displayName, changes }) => {
            said("group removed", { displayName });
            told(changes);
          })
          .mapErr(refusalOf),
    };
  };

  // ---- endpoints ----

  const one = (status: number, wire: Wire, shape: Shape, headers: Record<string, string> = {}): Answer => ({
    status,
    body: shape(wire),
    headers: { "Content-Location": wire.meta.location, ...headers },
  });
  const notAllowed = (allow: string) => no(405, `only ${allow} here`, undefined, { Allow: allow });
  const notOffered = (what: string) => no(501, `${what} is not offered; see ${BASE}/ServiceProviderConfig`);
  // The provider may tell nobody but its own log, and then calls the whole sync failed. What
  // is wrong with a value may quote it, so that is for the answer alone.
  const changeRefused =
    (kind: Kind, id?: string) =>
    ({ status, detail, scimType }: Refusal) => {
      if (status < 500 && status !== 404)
        log.warn("scim change refused", {
          why: scimType === "invalidValue" ? "a value it sent is missing or not valid" : detail,
          of: kind.schema === URN.user ? "user" : "group",
          scim_id: id,
          ...via,
        });
    };
  const collection = async (req: Request, method: string, kind: Kind, q: URLSearchParams): Promise<Out> => {
    if (method !== "GET" && method !== "POST") return notAllowed("GET, POST");
    const shape = shapeOf(q, kind.schema);
    if (shape.isErr()) return err(shape.error);
    if (method === "POST")
      return (await kind.add(req))
        .orTee(changeRefused(kind))
        .map((wire) => one(201, wire, shape.value, { Location: wire.meta.location }));
    return pageOf(q).andThen((page) =>
      kind.list(q, page).map(({ rows, total }) => listOf(rows.map(shape.value), total, page.startIndex)),
    );
  };
  const single = async (req: Request, method: string, kind: Kind, id: string, q: URLSearchParams): Promise<Out> => {
    if (method === "PATCH") return notOffered("PATCH");
    if (method !== "GET" && method !== "PUT" && method !== "DELETE") return notAllowed("GET, PUT, DELETE");
    const shape = shapeOf(q, kind.schema);
    if (shape.isErr()) return err(shape.error);
    const found = kind.read(id);
    if (found.isErr()) return err(found.error);
    // RFC 9110 §13.1.1: nothing here has an ETag, so none can match.
    const match = req.headers.get("if-match");
    if (match !== null && match.trim() !== "*") return no(412, "there are no ETags here for If-Match to match");
    if (method === "GET") return ok(one(200, found.value, shape.value));
    const refused = changeRefused(kind, id);
    if (method === "PUT")
      return (await kind.replace(id, req)).orTee(refused).map((wire) => one(200, wire, shape.value));
    return kind
      .remove(id)
      .orTee(refused)
      .map(() => ({ status: 204 }));
  };
  // Read-only and the same for everyone, so paging and the rest are not looked at (RFC 7644 §4).
  const discovery = (method: string, all: { id: string }[], id: string | undefined, q: URLSearchParams): Out => {
    if (method !== "GET") return notAllowed("GET");
    if (q.has("filter")) return no(403, "nothing can be filtered here");
    if (id === undefined) return ok(listOf(all));
    const found = all.find((x) => x.id.toLowerCase() === id.toLowerCase());
    return found ? ok({ status: 200, body: found }) : no(404, "no such schema or resource type");
  };

  const answer = async (req: Request, address: string): Promise<Out> => {
    const { pathname, searchParams: q } = urlOf(req);
    if (pathname !== BASE && !pathname.startsWith(`${BASE}/`))
      return no(404, "this is not SCIM 2.0, which is at /scim/v2");
    const origin = at(req);
    if (!origin) return no(400, "unknown address; list it under daemon.origins");
    if (!signsInAt(own, origin)) return insecure(req, origin, address);
    const base = `${origin}${BASE}`;
    // GET without its body, which the server leaves out itself.
    const method = req.method === "HEAD" ? "GET" : req.method;
    const path = attempt("scim", () => decodeURIComponent(pathname.slice(BASE.length))).unwrapOr("");
    const [endpoint, id, ...rest] = path.split("/").filter(Boolean);
    // Open, as it says how to authenticate (RFC 7643 §5).
    if (endpoint === "ServiceProviderConfig" && id === undefined && method === "GET")
      return q.has("filter") ? no(403, "nothing can be filtered here") : ok({ status: 200, body: configAt(base) });
    const allowed = admitted(req, address);
    if (allowed.isErr()) return err(allowed.error);
    if (endpoint === "Me") return notOffered("/Me");
    if (endpoint === "Bulk") return notOffered("Bulk");
    if (endpoint === ".search" || id === ".search") return notOffered("Searching by POST");
    if (rest.length > 0) return no(404, "no such endpoint");
    if (endpoint === "ServiceProviderConfig" && id === undefined) return notAllowed("GET");
    if (endpoint === "Schemas") return discovery(method, schemasAt(base), id, q);
    if (endpoint === "ResourceTypes") return discovery(method, resourceTypesAt(base), id, q);
    const kind = endpoint === "Users" ? users(base) : endpoint === "Groups" ? groups(base) : undefined;
    if (!kind) return no(404, "no such endpoint");
    return id === undefined ? collection(req, method, kind, q) : single(req, method, kind, id, q);
  };
  return {
    routes: routesOf(async (req, srv) => {
      const address = addressOf(req, srv.requestIP(req)?.address, config.daemon.origins !== undefined);
      return answer(req, address)
        .catch((e: unknown) =>
          no(500, "something went wrong; the log has it", undefined, undefined).mapErr((r) => ({
            ...r,
            from: fail("scim", e instanceof Error ? e.message : "handler threw", e),
          })),
        )
        .then((r) => r.match(respondTo(req), (why) => refuse(req, why)));
    }),
  };
};
const respondTo = (req: Request) => (a: Answer) => respond(req, a);
// One handler, under a route for each endpoint so that telemetry can tell them apart.
const routesOf = (handler: Handler): Record<string, Handler> =>
  Object.fromEntries(
    ["Users", "Users/:id", "Groups", "Groups/:id"]
      .map((path) => `${BASE}/${path}`)
      .concat("/scim/*")
      .map((path) => [path, handler]),
  );
