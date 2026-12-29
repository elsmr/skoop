// The daemon as an MCP server (streamable HTTP at /mcp). Its tools are the
// operations in contract ops.ts that carry a `tool`, run by the same handlers
// as their HTTP routes; this file only translates.
import {
  createMcpHandler,
  type CallToolResult,
  McpServer,
  type StandardSchemaWithJSON,
} from "@modelcontextprotocol/server";
import { type AuthScope, type Op, ops, toolScopes } from "@skoop/contract";
import { annotate, CIMD_SCOPES, type Db, getUser, scopesOf } from "@skoop/core";
import { toJsonSchema } from "@valibot/to-json-schema";
import * as v from "valibot";
import { crossOrigin, metadataUrl } from "./http";
import { type Handlers, handlerOf, inputOf, names } from "./ops";
import type { Caller } from "./oauth";
import { describe, lift } from "@skoop/std/result";

export type Authenticate = (
  req: Request,
  resource: "mcp",
) => Promise<{ caller: Caller; scopes: readonly AuthScope[] } | Response>;

type ToolOp = Extract<Op, { tool: object }>;
const isTool = (op: Op): op is ToolOp => op.tool !== undefined;
export const tools = names.flatMap((name) => {
  const op: Op = ops[name];
  return isTool(op) ? [{ name, op }] : [];
});

const TARGETS = ["draft-2020-12", "draft-07", "openapi-3.0"] as const;
// The SDK validates with the schema itself and advertises the JSON Schema
// derived from it. What JSON Schema cannot say (a transform, a custom check)
// is left out of the advertisement and still enforced by the validation.
export const withJson = <S extends v.GenericSchema>(
  schema: S,
): StandardSchemaWithJSON<v.InferInput<S>, v.InferOutput<S>> => {
  const json = (typeMode: "input" | "output") => (o: { target: string }) => ({
    ...toJsonSchema(schema, {
      target: TARGETS.find((t) => t === o.target) ?? "draft-2020-12",
      typeMode,
      errorMode: "ignore",
    }),
  });
  return { "~standard": { ...schema["~standard"], jsonSchema: { input: json("input"), output: json("output") } } };
};
// A tool takes one object: the operation's path params, query and body side by side.
export const argsOf = (op: ToolOp) => v.object({ ...op.params?.entries, ...op.query?.entries, ...op.body?.entries });
const pick = (args: Record<string, unknown>, fields: ToolOp["params"]) =>
  fields
    ? Object.fromEntries(Object.keys(fields.entries).flatMap((k) => (k in args ? [[k, args[k]]] : [])))
    : undefined;

const INSTRUCTIONS = `Skoop is a self-hosted media library that finds, downloads and organizes movies and series.
Titles are identified by IMDb id (tt…): search_titles finds them, get_title shows seasons, episodes and quality profiles.
To download: add_download picks the best release itself; find_releases first if the user wants to choose, then pass a candidate's \`release.infoHash\` in lower case, else its \`release.title\`, as \`release\`.
follow keeps a series downloading as new episodes air. list_downloads and get_download show progress.`;

export const mcpApi = (o: {
  db: Db;
  handlers: Handlers;
  authenticate: Authenticate;
  // The daemon's origin this request came through; undefined for a host that is not ours.
  at: (req: Request) => string | undefined;
  localize: (value: unknown) => unknown;
  version: string;
}) => {
  // Listed: the tools this user's role could ever be granted. A tool the
  // token itself lacks answers with an insufficient_scope challenge naming
  // the scope, so the client can ask the user for it (step-up authorization).
  const serverFor = (caller: Caller, granted: readonly AuthScope[]) => {
    const role = caller.userId === undefined ? undefined : getUser(o.db, caller.userId).unwrapOr(undefined)?.role;
    const possible = role ? scopesOf(role) : granted;
    const server = new McpServer({ name: "skoop", version: o.version }, { instructions: INSTRUCTIONS });
    for (const { name, op } of tools.filter((t) => possible.includes(t.op.scope))) {
      const run = handlerOf(o.handlers, name);
      server.registerTool(
        op.tool.name,
        {
          title: op.tool.title,
          description: op.summary,
          inputSchema: withJson(argsOf(op)),
          outputSchema: withJson(op.output),
          annotations: { title: op.tool.title, ...op.tool.annotations },
          scopeChallenge: () =>
            granted.includes(op.scope)
              ? undefined
              : { scopes: [op.scope, ...granted], errorDescription: `${op.tool.name} needs scope ${op.scope}` },
        },
        async (args: Record<string, unknown>): Promise<CallToolResult> => {
          annotate({ "skoop.tool": op.tool.name });
          const raw = { params: pick(args, op.params), query: pick(args, op.query), body: pick(args, op.body) };
          return lift(inputOf(op, raw, caller))
            .andThen(run)
            .match(
              (value) => {
                const out = o.localize(value);
                return { structuredContent: out, content: [{ type: "text", text: JSON.stringify(out) }] };
              },
              (f) => ({ isError: true, content: [{ type: "text", text: describe(f) }] }),
            );
        },
      );
    }
    return server;
  };

  const serve = async (req: Request, server: Bun.Server<unknown>): Promise<Response> => {
    const who = await o.authenticate(req, "mcp");
    if (who instanceof Response) return who;
    // A tool call can outlast Bun's idle timeout (indexers, provider retries);
    // only a caller with a valid token gets to hold the socket that long.
    server.timeout(req, 0);
    // Asked again once the whole body is here: it can be held back until after they were turned off.
    const body = req.body ? await req.arrayBuffer() : undefined;
    const still = body ? await o.authenticate(req, "mcp") : who;
    if (still instanceof Response) return still;
    const whole = body
      ? new Request(req.url, { method: req.method, headers: req.headers, body, signal: req.signal })
      : req;
    const resource = new URL("/mcp", still.caller.origin);
    // Stateless: every request gets a server built for its own token.
    return createMcpHandler(() => serverFor(still.caller, still.scopes)).fetch(whole, {
      authInfo: {
        token: "",
        clientId: still.caller.client ?? "",
        scopes: [...still.scopes],
        resource,
        resourceMetadataUrl: metadataUrl(still.caller.origin, "mcp"),
      },
    });
  };
  // RFC 9728 metadata, per origin: a self-hosted daemon has no one URL. The
  // origin's own document is for a token good for both /mcp and /api.
  const metadata = (path: "/mcp" | "/api" | "", scopes: readonly string[], name: string) => (req: Request) => {
    const origin = o.at(req);
    if (!origin) return Response.json({ error: "unknown origin; list it under daemon.origins" }, { status: 400 });
    return Response.json({
      resource: `${origin}${path}`,
      authorization_servers: [origin],
      scopes_supported: scopes,
      bearer_methods_supported: ["header"],
      resource_name: name,
    });
  };
  return {
    routes: {
      // The 401's challenge says where to get a token; the session headers are the transport's.
      "/mcp": crossOrigin(
        { GET: serve, POST: serve, DELETE: serve },
        "WWW-Authenticate, Mcp-Session-Id, Mcp-Protocol-Version",
      ),
      "/.well-known/oauth-protected-resource": crossOrigin({ GET: metadata("", CIMD_SCOPES, "Skoop") }),
      "/.well-known/oauth-protected-resource/mcp": crossOrigin({ GET: metadata("/mcp", toolScopes, "Skoop MCP") }),
      "/.well-known/oauth-protected-resource/api": crossOrigin({ GET: metadata("/api", CIMD_SCOPES, "Skoop API") }),
    },
  };
};
