import { chmodSync } from "node:fs";
import { attemptAsync, type RA } from "./result";

// Permissions are OAuth scopes (RFC 6749 §3.3); a role is a named bundle of
// them. Routes check a scope, never a role, so a token can carry less than
// its user's role and a role change reaches every token at its next refresh.
export const SCOPES = [
  "library:read",
  "media:read",
  "account",
  "jobs:write",
  "follows:write",
  "library:write",
  "users:read",
  "users:write",
  "settings:read",
  "settings:write",
  // Builtin torrent RPC between skoop processes; no role grants it.
  "torrents",
] as const;
// `Scope` is taken by follows; this is the OAuth one.
export type AuthScope = (typeof SCOPES)[number];

export const ROLES = ["viewer", "manager", "owner"] as const;
export type Role = (typeof ROLES)[number];

const VIEWER: readonly AuthScope[] = ["library:read", "media:read", "account"];
const MANAGER: readonly AuthScope[] = [...VIEWER, "jobs:write", "follows:write", "library:write"];
const OWNER: readonly AuthScope[] = [...MANAGER, "users:read", "users:write", "settings:read", "settings:write"];
const BY_ROLE: Record<Role, readonly AuthScope[]> = { viewer: VIEWER, manager: MANAGER, owner: OWNER };
const CLI: readonly AuthScope[] = ["torrents"];

export const scopesOf = (role: Role): readonly AuthScope[] => BY_ROLE[role];
export const isScope = (s: string): s is AuthScope => SCOPES.some((x) => x === s);
export const isRole = (s: string): s is Role => ROLES.some((x) => x === s);
// `granted` is a space-delimited scope string as carried in a token.
export const hasScope = (granted: string, scope: AuthScope) => granted.split(" ").includes(scope);

// The two first-party OAuth clients. The web app is public (PKCE); the CLI is
// confidential, its secret a file only the daemon's user can read, and it may
// only drive the builtin torrent engine.
export const CLIENTS = {
  web: {
    id: "skoop-web",
    grants: ["authorization_code", "refresh_token", "urn:ietf:params:oauth:grant-type:token-exchange"],
    scopes: OWNER,
  },
  cli: { id: "skoop-cli", grants: ["client_credentials"], scopes: CLI },
} as const;
export type ClientId = (typeof CLIENTS)[keyof typeof CLIENTS]["id"];

export const hashPassword = (plain: string) => Bun.password.hash(plain, { algorithm: "argon2id" });
export const verifyPassword = (plain: string, hash: string) => Bun.password.verify(plain, hash);

// Opaque credentials: session ids, refresh ids, setup tokens, client secrets.
export const secret = (bytes = 32) =>
  crypto.getRandomValues(new Uint8Array(bytes)).toBase64({ alphabet: "base64url", omitPadding: true });

// Key material lives in the data dir, created on first use, readable by the
// daemon's user only.
const persisted = (path: string, make: () => Promise<string>): RA<string> =>
  attemptAsync(
    "auth",
    (async () => {
      const file = Bun.file(path);
      if (await file.exists()) return (await file.text()).trim();
      const value = await make();
      await Bun.write(file, value, { createPath: true });
      chmodSync(path, 0o600);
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
export const readCliSecret = (path: string): RA<string> =>
  attemptAsync("auth", Bun.file(path).text()).map((s) => s.trim());
