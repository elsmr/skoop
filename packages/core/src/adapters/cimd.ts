import { lookup } from "node:dns/promises";
import { BlockList, isIPv6 } from "node:net";
import * as v from "valibot";
import { parse } from "@skoop/contract";
import { attemptAsync, err, errAsync, fail, ok, okAsync, parseJson, type R, type RA } from "@skoop/std/result";
import { request, statusOf, underTest } from "./http";

// OAuth Client ID Metadata Documents (draft-ietf-oauth-client-id-metadata-document-03,
// "CIMD" below): a client whose client_id is a URL serving its own registration.

const SCOPE = "cimd";
// §10.11 recommends reading no more than 5 kB.
const MAX_BYTES = 5 * 1024;
const TIMEOUT_MS = 5000;
// §6.2: a floor and a ceiling on how long a document is trusted, whatever its
// Cache-Control says; the floor also keeps no-store from causing a fetch per request.
const MIN_TTL_S = 60;
const DEFAULT_TTL_S = 300;
const MAX_TTL_S = 24 * 3600;
const GRANTS = ["authorization_code", "refresh_token"] as const;

// §3: https, a path other than /, no userinfo, no fragment, no dot segments.
// The URL parser resolves dot segments and §3 forbids comparing normalised
// forms, so an id that is not already in its parser's normal form is refused.
export const isClientIdUrl = (id: string): boolean => {
  if (!URL.canParse(id) || id.includes("#")) return false;
  const u = new URL(id);
  return u.protocol === "https:" && u.href === id && u.username === "" && u.password === "" && u.pathname !== "/";
};

// §10.7: never fetch a special-use address (RFC 6890, the IANA special-purpose
// registries) or a multicast one. IPv4 rules also match IPv4-mapped IPv6.
const SPECIAL = (() => {
  const list = new BlockList();
  const v4: [string, number][] = [
    ["0.0.0.0", 8],
    ["10.0.0.0", 8],
    ["100.64.0.0", 10],
    ["127.0.0.0", 8],
    ["169.254.0.0", 16],
    ["172.16.0.0", 12],
    ["192.0.0.0", 24],
    ["192.0.2.0", 24],
    ["192.88.99.0", 24],
    ["192.168.0.0", 16],
    ["198.18.0.0", 15],
    ["198.51.100.0", 24],
    ["203.0.113.0", 24],
    ["224.0.0.0", 4],
    ["240.0.0.0", 4],
  ];
  const v6: [string, number][] = [
    ["::", 96],
    ["64:ff9b::", 96],
    ["64:ff9b:1::", 48],
    ["100::", 64],
    ["2001::", 23],
    ["2001:db8::", 32],
    ["2002::", 16],
    ["fc00::", 7],
    ["fe80::", 10],
    ["fec0::", 10],
    ["ff00::", 8],
  ];
  for (const [net, prefix] of v4) list.addSubnet(net, prefix, "ipv4");
  for (const [net, prefix] of v6) list.addSubnet(net, prefix, "ipv6");
  return list;
})();

// Loopback, private and other special-use addresses: where a document is never
// fetched from, and where a reverse proxy in front of the daemon may sit.
export const isSpecialAddress = (ip: string) => SPECIAL.check(ip, isIPv6(ip) ? "ipv6" : "ipv4");

// Every address the name resolves to must be public, so a name that also
// points inside the network is refused. Under test the fake upstream is
// loopback by design and every URL is rewritten to it.
const publicHost = (url: URL): RA<void> => {
  if (underTest()) return okAsync(undefined);
  return attemptAsync(SCOPE, lookup(url.hostname.replace(/^\[(.*)\]$/, "$1"), { all: true, verbatim: true })).andThen(
    (found) =>
      found.length > 0 && found.every((a) => !isSpecialAddress(a.address))
        ? ok(undefined)
        : err(fail(SCOPE, `${url.host} is a private or special-use address`)),
  );
};

const JSON_TYPE = /^application\/(?:[\w.+-]+\+)?json\s*(?:;|$)/i;

// The body up to MAX_BYTES; a longer one is an error, not a truncated document.
const capped = (res: Response): RA<string> =>
  attemptAsync(
    SCOPE,
    (async () => {
      const parts: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of res.body ?? new ReadableStream<Uint8Array>()) {
        size += chunk.byteLength;
        if (size > MAX_BYTES) return undefined;
        parts.push(chunk);
      }
      return new TextDecoder().decode(Buffer.concat(parts));
    })(),
  ).andThen((text) => (text === undefined ? err(fail(SCOPE, "the document is over 5 kB")) : ok(text)));

const ttlSeconds = (cacheControl: string | null): number => {
  const cc = (cacheControl ?? "").toLowerCase();
  const maxAge = /(?:^|,)\s*max-age\s*=\s*"?(\d+)/.exec(cc)?.[1];
  const asked = /\bno-(?:store|cache)\b/.test(cc) ? 0 : maxAge === undefined ? DEFAULT_TTL_S : Number(maxAge);
  return Math.min(MAX_TTL_S, Math.max(MIN_TTL_S, asked));
};

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
// MCP 2025-11-25, Communication Security: every redirect URI is https or loopback.
const redirectable = (s: string) => {
  if (!URL.canParse(s)) return false;
  const u = new URL(s);
  return u.protocol === "https:" || (u.protocol === "http:" && LOOPBACK.has(u.hostname));
};

// Of RFC 7591's client metadata, what this server acts on or shows.
const Document = v.object({
  client_id: v.string(),
  // Asserted by the client (§10.10); the consent page shows the client_id's host beside it.
  client_name: v.optional(
    v.pipe(
      v.string(),
      v.trim(),
      v.nonEmpty(),
      v.transform((s) => s.slice(0, 80)),
    ),
  ),
  client_uri: v.optional(v.pipe(v.string(), v.url())),
  logo_uri: v.optional(v.pipe(v.string(), v.url())),
  redirect_uris: v.pipe(
    v.array(v.pipe(v.string(), v.check(redirectable, "redirect URIs must be https, or http on a loopback address"))),
    v.nonEmpty(),
  ),
  grant_types: v.optional(v.array(v.string())),
  response_types: v.optional(v.array(v.string())),
  token_endpoint_auth_method: v.optional(v.string()),
  token_endpoint_auth_methods_supported: v.optional(v.array(v.string())),
});
type Document = v.InferOutput<typeof Document>;

export type ClientMetadata = {
  id: string;
  name?: string;
  redirectUris: string[];
  grants: (typeof GRANTS)[number][];
  // Epoch ms after which the document is fetched again.
  expiresAt: number;
};

const accept = (id: string, d: Document, ttl: number): R<ClientMetadata> => {
  // §4: the document names itself, compared as strings.
  if (d.client_id !== id) return err(fail(SCOPE, "the document's client_id is not its URL"));
  // §5: with neither field the method is none; there is no secret to share,
  // and this server verifies no client keys, so only public clients pass.
  const methods = d.token_endpoint_auth_methods_supported ?? [d.token_endpoint_auth_method ?? "none"];
  if (!methods.includes("none"))
    return err(fail(SCOPE, "only public clients are supported: token_endpoint_auth_method must be none"));
  // §6: what the client declares must meet what this server supports.
  const grants = d.grant_types ?? ["authorization_code"];
  if (!grants.includes("authorization_code") || !(d.response_types ?? ["code"]).includes("code"))
    return err(fail(SCOPE, "the client must use the authorization code grant"));
  return ok({
    id,
    ...(d.client_name ? { name: d.client_name } : {}),
    redirectUris: d.redirect_uris,
    // A document without grant_types gets refresh too: RFC 7591's default
    // (authorization_code alone) would leave an MCP client signing in hourly.
    grants: GRANTS.filter((g) => d.grant_types?.includes(g) ?? true),
    expiresAt: Date.now() + ttl * 1000,
  });
};

// §6: 200 only, never a redirect, JSON only, read up to the cap.
export const clientMetadata = (id: string): RA<ClientMetadata> => {
  if (!isClientIdUrl(id)) return errAsync(fail(SCOPE, "client_id must be an https URL with a path, in normal form"));
  return publicHost(new URL(id))
    .andThen(() =>
      request(SCOPE, id, {
        headers: { Accept: "application/json" },
        redirect: "manual",
        timeoutMs: TIMEOUT_MS,
        retries: 1,
      }).mapErr((f) =>
        // A connection or TLS error can name addresses and ports behind the
        // client's host, and its message reaches the consent page; the detail
        // rides as the cause, which log.failure prints.
        statusOf(f) === undefined ? fail(SCOPE, "could not fetch the client's metadata document", f.cause) : f,
      ),
    )
    .andThen((res) => {
      if (res.status !== 200 || !JSON_TYPE.test(res.headers.get("content-type") ?? "")) {
        void res.body?.cancel();
        return errAsync(
          fail(SCOPE, `expected a 200 JSON document, got ${res.status} ${res.headers.get("content-type")}`),
        );
      }
      return capped(res).map((text) => ({ text, ttl: ttlSeconds(res.headers.get("cache-control")) }));
    })
    .andThen(({ text, ttl }) =>
      parseJson(text, SCOPE)
        .andThen(parse(SCOPE, Document))
        .andThen((d) => accept(id, d, ttl)),
    );
};
