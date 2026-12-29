import { writeFile } from "node:fs/promises";
import { type AuthScope, type Role, SCOPES, USER_NAME_MAX } from "@skoop/contract";
import { attemptAsync, type RA } from "@skoop/std/result";

// Routes check a scope, never a role, so a token can carry less than its
// user's role. A demotion takes scopes from the tokens already out at once; a
// promotion reaches each at its next refresh.

const VIEWER: readonly AuthScope[] = ["library:read", "media:read", "account", "watch"];
const MANAGER: readonly AuthScope[] = [...VIEWER, "downloads:write", "follows:write", "library:write"];
const OWNER: readonly AuthScope[] = [...MANAGER, "users:read", "users:write", "settings:read", "settings:write"];
const BY_ROLE: Record<Role, readonly AuthScope[]> = { viewer: VIEWER, manager: MANAGER, owner: OWNER };
// What one Skoop process asks of another: the builtin client's RPC, and
// `skoop library enrich` handing its run to the daemon and watching it.
const CLI: readonly AuthScope[] = ["torrents", "downloads:write", "follows:write", "library:read"];

// What a client identified by its metadata document (an MCP client, say) may
// be granted, before the user's role narrows it. /mcp advertises only the
// scopes its tools need: contract ops.ts `toolScopes`.
export const CIMD_SCOPES: readonly AuthScope[] = SCOPES.filter((s) => s !== "torrents");

export const scopesOf = (role: Role): readonly AuthScope[] => BY_ROLE[role];
export const isScope = (s: string): s is AuthScope => SCOPES.some((x) => x === s);
// `granted` is a space-delimited scope string as carried in a token.
export const hasScope = (granted: string, scope: AuthScope) => granted.split(" ").includes(scope);

// The first-party OAuth clients. The web app is public (PKCE); the CLI is
// confidential, its secret a file only the daemon's user can read, and it may
// only drive the builtin torrent engine; the TV app is public and signs in
// with a code typed on the web app (RFC 8628; the grant name is the
// library's spelling, the wire uses the RFC's).
export const DEVICE_GRANT = "urn:ietf:params:oauth:grant-type:device_code";
export const CLIENTS = {
  web: {
    id: "skoop-web",
    grants: ["authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:token-exchange"],
    scopes: OWNER,
  },
  cli: { id: "skoop-cli", grants: ["client_credentials"], scopes: CLI },
  tv: { id: "skoop-tv", grants: ["custom:device_code", "refresh_token"], scopes: OWNER },
} as const;

export const hashPassword = (plain: string) => Bun.password.hash(plain, { algorithm: "argon2id" });
export const verifyPassword = (plain: string, hash: string) => Bun.password.verify(plain, hash);

// What a provider calls someone, as a user name Skoop takes (contract USER_NAME):
// often an email address, whose domain says nothing in one household.
export const userNameFrom = (given: string): string =>
  (given.slice(0, 256).split("@")[0] ?? "")
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\w.-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, USER_NAME_MAX) || "user";

// A SCIM userName as it is compared: without case, whatever keyboard it was typed on.
// RFC 8265 3.3 without its last two steps: which characters a name may hold, and
// which way it runs, are the provider's to decide.
export const comparableName = (userName: string): string =>
  userName
    .replace(/[\uff00-\uffef\u3000]/g, (c) => c.normalize("NFKC"))
    .toLowerCase()
    .normalize("NFC");

// Opaque credentials: session ids, refresh ids, setup tokens, client secrets.
export const secret = (bytes = 32) =>
  crypto.getRandomValues(new Uint8Array(bytes)).toBase64({ alphabet: "base64url", omitPadding: true });

// The setup code a fresh install is claimed with: 8 symbols of Crockford
// base32 (40 bits), read from a log and typed by hand, so no I/L/O/U and
// case does not matter. The claim endpoint rotates it after a few misses.
const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const SETUP_CODE_LENGTH = 8;
export const setupCode = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(SETUP_CODE_LENGTH)), (b) => CODE_ALPHABET[b & 31]).join("");
export const formatSetupCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
// What a human typed or pasted, back to the alphabet: case, dashes, spaces
// and the look-alikes Crockford folds (I/L → 1, O → 0).
export const normalizeSetupCode = (raw: string) =>
  raw
    .toUpperCase()
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0")
    .replace(/[^0-9A-HJKMNP-TV-Z]/g, "")
    .slice(0, SETUP_CODE_LENGTH);

// Key material lives in the data dir, created on first use, readable by the
// daemon's user only.
const persisted = (path: string, make: () => Promise<string>): RA<string> =>
  attemptAsync(
    "auth",
    (async () => {
      const file = Bun.file(path);
      if (await file.exists()) return (await file.text()).trim();
      const value = await make();
      await writeFile(path, value, { mode: 0o600 });
      return value;
    })(),
  );

// OIDC requires RS256, hence RSA rather than Ed25519.
const rsaPem = async () => {
  const { privateKey } = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  const der = new Uint8Array(await crypto.subtle.exportKey("pkcs8", privateKey));
  const lines = der.toBase64().match(/.{1,64}/g) ?? [];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join("\n")}\n-----END PRIVATE KEY-----\n`;
};
export const signingKey = (path: string): RA<string> => persisted(path, rsaPem);
export const cliSecret = (path: string): RA<string> => persisted(path, async () => secret(32));
// Hex, so a prefix of it can go in a DNS label.
export const serverId = (path: string): RA<string> =>
  persisted(path, async () => crypto.randomUUID().replaceAll("-", ""));
export const readCliSecret = (path: string): RA<string> =>
  attemptAsync("auth", Bun.file(path).text()).map((s) => s.trim());
