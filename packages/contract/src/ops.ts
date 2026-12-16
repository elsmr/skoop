// Every JSON route of the daemon's API, as data: the HTTP routes and the MCP
// tools are both generated from this table (api ops.ts, mcp.ts), so a route
// and its tool cannot disagree on a field, a scope or a reply.
import * as v from "valibot";
import { FollowCheck, FollowRequest, FollowUpdate, positive } from "./api";
import { type AuthScope, Download, Follow } from "./domain";

type Schema = v.GenericSchema;
type Fields = v.ObjectSchema<v.ObjectEntries, undefined>;

// MCP ToolAnnotations: hints a client may show or act on (ask before a
// destructive call, retry an idempotent one), never a security boundary.
// `openWorldHint`: the tool reaches past this daemon (indexers, metadata).
export type ToolAnnotations = {
  readOnlyHint: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint: boolean;
};
export type Tool = { name: string; title: string; annotations: ToolAnnotations };

// `params` and `query` arrive as text and are read into their schema's types
// (numbers, a present flag as true) before validation; declare them as what
// they mean, not as strings. `summary` is also the tool's description, so it
// is written for someone deciding whether to call it.
type Base = {
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  path: `/api/${string}`;
  scope: AuthScope;
  summary: string;
  params?: Fields;
  query?: Fields;
  output: Schema;
};
// A tool's arguments are its params, query and body merged into one object,
// so a tool's body has to be one too.
export type Op = (Base & { body?: Schema; tool?: undefined }) | (Base & { body?: Fields; tool: Tool });

const Id = v.object({ id: positive });

export const FollowResult = v.object({ follow: Follow, downloads: v.array(Download), notes: v.array(v.string()) });

export const ops = {
  listFollows: {
    method: "GET",
    path: "/api/follows",
    scope: "library:read",
    summary: "Every follow: a show or movie Skoop watches and downloads new episodes or a release of as they appear.",
    output: v.array(Follow),
    tool: {
      name: "list_follows",
      title: "List follows",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
  },
  follow: {
    method: "POST",
    path: "/api/follows",
    scope: "follows:write",
    summary: "Follow a title so Skoop downloads what it wants of it as releases appear.",
    body: FollowRequest,
    output: Follow,
    tool: {
      name: "follow",
      title: "Follow a title",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
  },
  checkFollows: {
    method: "POST",
    path: "/api/follows/check",
    scope: "follows:write",
    summary:
      "Search now for what the named follows (or every active one) still want, instead of waiting for the timer.",
    body: FollowCheck,
    output: v.array(FollowResult),
    tool: {
      name: "check_follows",
      title: "Check follows now",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
  },
  updateFollow: {
    method: "PATCH",
    path: "/api/follows/:id",
    scope: "follows:write",
    summary: "Pause or resume a follow; `skip: []` fetches seasons that were deleted again.",
    params: Id,
    body: FollowUpdate,
    output: Follow,
    tool: {
      name: "update_follow",
      title: "Pause or resume a follow",
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
  },
  unfollow: {
    method: "DELETE",
    path: "/api/follows/:id",
    scope: "follows:write",
    summary: "Stop following a title. What is already downloaded stays.",
    params: Id,
    output: v.object({ deleted: v.boolean() }),
    tool: {
      name: "unfollow",
      title: "Unfollow a title",
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
    },
  },
} as const satisfies Record<string, Op>;
export type Ops = typeof ops;
