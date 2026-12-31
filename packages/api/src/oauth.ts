import { timingSafeEqual } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { isIP } from "node:net";
import {
  AccessTokenVerifier,
  type AccessTokenPayload,
  type AuthorizationRequest,
  AuthorizationServer,
  type AuthorizationServerOptions,
  CustomGrant,
  DateInterval,
  DEFAULT_AUTHORIZATION_SERVER_OPTIONS,
  type JwtInterface,
  JwtService,
  type OAuthAuthCode,
  type OAuthAuthCodeRepository,
  type OAuthClient,
  type OAuthClientRepository,
  OAuthException,
  OAuthRequest,
  OAuthResponse,
  type OAuthScope,
  type OAuthScopeRepository,
  type OAuthToken,
  type OAuthTokenRepository,
  type OAuthUser,
  type OAuthUserRepository,
  type RequestInterface,
} from "@jmondi/oauth2-server";
import { handleVanillaError, requestFromVanilla, responseToVanilla } from "@jmondi/oauth2-server/vanilla";
import {
  type AuthScope,
  ClientRegistration,
  toolScopes,
  ConsentDecision,
  type ConsentRedirect,
  type ConsentView,
  Device,
  DeviceDecision,
  Login,
  Claim,
  type DeviceAsk,
  type DeviceView,
  type OAuthStatus,
  RESOURCES,
  type Resource,
  type LinkError,
  ProviderLinkAsk,
  type Role,
  SCOPE_GROUPS,
  SCOPES,
} from "@skoop/contract";
import {
  CIMD_SCOPES,
  claimOwner,
  clientMetadata,
  CLIENTS,
  type Config,
  createPasswordSession,
  createSession,
  type Db,
  decideDeviceCode,
  deleteDeviceCode,
  deleteSession,
  DEVICE_GRANT,
  digest,
  type Fields,
  annotate,
  annotateCode,
  withUser,
  formatSetupCode,
  log,
  getCode,
  getDeviceCodeByUserCode,
  getRegisteredClient,
  getSession,
  getTokenByRefresh,
  getActiveUser,
  getUserByName,
  hasGrant,
  hasScope,
  inSession,
  hashPassword,
  hasOwner,
  hasIdentity,
  familyOf,
  linkIdentity,
  unlinkIdentity,
  insertCode,
  insertDeviceCode,
  insertToken,
  isClientIdUrl,
  isInScim,
  isScope,
  isSignInLive,
  markClientUsed,
  normalizeSetupCode,
  LOGOUT_AGE_S,
  type OidcIdentity,
  type OidcLogout,
  oidcProvider,
  pendingDeviceCodes,
  pollDeviceCode,
  type ProviderSession,
  publicUrl,
  redact,
  registerClient,
  revokeCode,
  revokeFamily,
  revokeToken,
  scimRoleOf,
  scopesOf,
  secret,
  type Session,
  signInIdentity,
  signOutAtProvider,
  SETUP_CODE_LENGTH,
  isOwnOrigin,
  isSecureUrl,
  isSpecialAddress,
  setupCode,
  setRefresh,
  setTokenDevice,
  revokeDeviceFamilies,
  type User,
  verifyPassword,
} from "@skoop/core";
import { attempt, ok, parseJson, type R } from "@skoop/std/result";
import { bodyWithin, crossOrigin, metadataUrl, urlOf } from "./http";
import * as v from "valibot";

// `origin` is the daemon's address the caller came through: the issuer of
// any token minted for them, and where a TV that connected fetches from.
// `client` is the OAuth client the token was issued to.
// `live` tells whether the sign-in behind it still stands, for an answer that goes on for long.
export type Caller = { userId?: number; origin: string; client?: string; live: () => boolean };

// Whether signing in at the provider works on this address. RFC 9700 §2.6: its
// answer must not cross the network in clear.
export const signsInAt = (oidc: { allow_http: boolean }, origin: string) => oidc.allow_http || isSecureUrl(origin);

export type OAuthDeps = {
  db: Db;
  config: Config;
  // PEM private key; see core signingKey().
  key: string;
  // client_secret of the skoop-cli client; see core cliSecret().
  cliSecret: string;
  // Where the current setup code is mirrored for `skoop claim`; see core paths.setupCode.
  setupFile?: string;
  // A TV asked for a code; the web app turns this into a prompt.
  onDevicePending?: (d: DeviceAsk) => void;
};

const OIDC_SCOPES = ["openid", "profile"];
const EXCHANGE = "urn:ietf:params:oauth:grant-type:token-exchange";
const COOKIE = "skoop_as";
// The browser app's tokens travel as cookies it cannot read; see /oauth/token.
const ACCESS_COOKIE = "skoop_at";
const REFRESH_COOKIE = "skoop_rt";
const TOKEN_PATH = "/oauth/token";
// Under the refresh cookie's path, or a browser would not send it along.
const LOGOUT_PATH = `${TOKEN_PATH}/logout`;
// RFC 8628: how long a code shown on a TV stays claimable, and how often the TV may ask.
const DEVICE_TTL = Temporal.Duration.from({ minutes: 10 });
const DEVICE_INTERVAL_S = 5;
// Sign-in at an OpenID provider. Each attempt is a cookie of its own, named by
// its state, so that two tabs do not undo each other; only the paths under
// OIDC_PATH ever get them. PENDING_BYTES and PENDING_MAX keep one under a
// browser's 4 kB and all of them under the 8 kB many proxies allow a header.
const OIDC_PATH = "/oauth/oidc";
// The web app's page with "Link …" on it, where linking comes back to.
const LINK_PATH = "/settings";
const PENDING_COOKIE = "skoop_oidc_";
const PENDING_TTL_S = 10 * 60;
const PENDING_MAX = 3;
const PENDING_BYTES = 2200;
const Pending = v.object({
  // The user it is to be linked to and the hash of the session they asked in, so
  // that it ends with that; absent for a sign-in.
  link: v.optional(v.object({ user: v.number(), session: v.string() })),
  state: v.string(),
  nonce: v.string(),
  verifier: v.string(),
  back: v.string(),
  at: v.number(),
});
type Pending = v.InferOutput<typeof Pending>;
const PENDING_NAME = new RegExp(`^${PENDING_COOKIE}[\\w-]{12}$`);
const pendingName = (state: string) => (/^[\w-]{43}$/.test(state) ? PENDING_COOKIE + state.slice(0, 12) : undefined);
// In constant time. By bytes, which timingSafeEqual throws over when they differ
// in number, as they can where the characters do not.
const same = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};
// Sealed with the server's key: an attempt to link was asked a password, so a
// sign-in must not be turned into one by editing the cookie in a borrowed browser.
const pendingCookies = (key: string) => {
  const seal = (body: string) => new Bun.CryptoHasher("sha256", key).update(`skoop oidc ${body}`).digest("base64url");
  return {
    pack: (p: Pending) => {
      const body = Buffer.from(JSON.stringify(p)).toString("base64url");
      return `${body}.${seal(body)}`;
    },
    unpack: (raw: string | undefined): Pending | undefined => {
      const [body = "", mac = ""] = (raw ?? "").split(".");
      if (!same(mac, seal(body))) return undefined;
      return parseJson(Buffer.from(body, "base64url").toString())
        .map((x) => (v.is(Pending, x) ? x : undefined))
        .unwrapOr(undefined);
    },
  };
};
// Up to four requests to the provider, 8 s each, where Bun gives an answer 10 s.
const OIDC_ANSWER_S = 40;
// Core §3.1.2.6: what a provider says that will not, or cannot, ask who someone is.
const NOT_AGAIN = new Set(["login_required", "interaction_required"]);
const CLOCK_SLACK_S = 30;
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
// The web app's page where a person approves a third-party client.
const CONSENT_PATH = "/consent";
// Third-party client documents held at once; a full cache just starts over.
const DOCUMENTS_MAX = 100;
// RFC 7591: the client_id given to a client that registered itself, opaque
// so it is never taken for a metadata document's URL. Anyone may register:
// so many per address an hour, so many unused or in use at once.
const REGISTERED_PREFIX = "dcr_";
const REGISTRATIONS_PER_ADDRESS = 10;
const REGISTRATION_WINDOW_MS = 60 * 60_000;
const REGISTERED_MAX = 1000;
const REGISTRATION_BYTES = 16 * 1024;
const isRegistered = (id: string) => id.startsWith(REGISTERED_PREFIX);
const isThirdParty = (id: string) => isClientIdUrl(id) || isRegistered(id);
// Failed logins per window: 10 per name gives someone who forgot their
// password room to try, yet holds an online guesser to about a thousand a day
// per account; 30 per address leaves room for a household behind one NAT.
// The window is also the longest Retry-After.
const LOGIN_WINDOW_MS = 15 * 60_000;
const NAME_FAILURES = 10;
const ADDRESS_FAILURES = 30;
const THROTTLED_KEYS = 10_000;
// Login does not limit a name's length; a throttle key does.
const NAME_KEY_MAX = 256;

// The library's repository contract is exception-based (OAuthException maps
// to the RFC 6749 error response), so this file is the one place that throws;
// .oxlintrc.json exempts it. Our own R failures are logged and rethrown as
// server errors here.
const take = <T>(r: R<T>): T =>
  r.match(
    (x) => x,
    (f) => {
      log.failure(f, "error");
      throw OAuthException.internalServerError(f.message);
    },
  );

const scopeEntities = (names: readonly string[]): OAuthScope[] => names.map((name) => ({ name }));
const scopeString = (scopes: OAuthScope[]) => scopes.map((s) => s.name).join(" ");
const instant = (d: Date) => Temporal.Instant.fromEpochMilliseconds(d.getTime());
const date = (i: Temporal.Instant) => new Date(i.epochMilliseconds);
const asUser = (u: User): OAuthUser => ({ id: u.id, name: u.name, role: u.role });

// The origin the browser sees: the forwarded one when a proxy sent it, the
// daemon's own Host header otherwise. Issuer, redirect URIs and cookie flags
// all follow from it. Forwarded headers are only read when `origins` is set,
// where a forgery can at most pick one of the operator's own.
export const originOf = (req: Request, forwarded: boolean): string => {
  const url = new URL(req.url, "http://localhost");
  if (!forwarded) return url.origin;
  // Either header may arrive alone: a TLS-terminating proxy that keeps Host
  // typically sends only -Proto.
  const first = (name: string) => req.headers.get(name)?.split(",")[0]?.trim();
  const host = first("x-forwarded-host") ?? url.host;
  const proto = first("x-forwarded-proto") ?? url.protocol.replace(":", "");
  return URL.canParse(`${proto}://${host}`) ? new URL(`${proto}://${host}`).origin : "";
};
// The caller's address, for throttling. Behind a proxy (`origins` set) it is
// the last X-Forwarded-For hop, the one the nearest proxy saw; the hops before
// it are the caller's to write. Behind a chain of proxies that hop is the next
// proxy, whose callers then share one count: over-throttling, never a bypass.
// The header is believed only from a peer on a loopback or private address,
// where a proxy can be: a caller reaching the daemon from outside directly
// would otherwise pick a fresh address per request. Nor is anything but an address one.
export const addressOf = (req: Request, peer: string | undefined, forwarded: boolean): string => {
  const proxied = forwarded && peer !== undefined && isSpecialAddress(peer);
  const hop = proxied ? req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() : undefined;
  return (hop && isIP(hop) ? hop : peer) || "unknown";
};
// Failures per key over a sliding window, in memory. A failure is counted
// before the work it guards, so parallel attempts cannot all slip under the
// limit; `forgive` takes back one that turned out to succeed. A full table
// drops its expired keys, then its longest-quiet one, so memory stays at most
// `keys` × `limit` timestamps.
export const failureWindow = (limit: number, windowMs: number, keys: number) => {
  const seen = new Map<string, number[]>();
  const live = (times: number[], now: number) => times.filter((t) => now - t < windowMs);
  return {
    // Seconds until `key` may try again; undefined while it is under the limit.
    retryAfter: (key: string): number | undefined => {
      const now = Date.now();
      const times = live(seen.get(key) ?? [], now);
      const oldest = times[0];
      return times.length < limit || oldest === undefined ? undefined : Math.ceil((oldest + windowMs - now) / 1000);
    },
    fail: (key: string) => {
      const now = Date.now();
      const times = [...live(seen.get(key) ?? [], now), now].slice(-limit);
      seen.delete(key);
      if (seen.size >= keys) for (const [k, ts] of seen) if (live(ts, now).length === 0) seen.delete(k);
      const quietest = seen.size >= keys ? seen.keys().next() : undefined;
      if (quietest && !quietest.done) seen.delete(quietest.value);
      seen.set(key, times);
    },
    forgive: (key: string) => {
      seen.get(key)?.pop();
    },
    clear: (key: string) => {
      seen.delete(key);
    },
  };
};
const throttled = (seconds: number, body: unknown = { error: "too many failed attempts; try again later" }) =>
  json(429, body, { "Retry-After": String(seconds) });
// What an unknown name's password is checked against, so that a miss costs
// the same argon2 as a wrong password and the timing does not tell them apart.
let unknownNameHash: Promise<string> | undefined;
const hashForUnknownName = () => (unknownNameHash ??= hashPassword(secret()));

// Anything but the three first-party ids is a client identified by its
// metadata document or registered at /oauth/register, which `thirdParty` resolves.
const clientRepo = (
  origin: string,
  cliSecret: string,
  thirdParty: (id: string) => Promise<OAuthClient>,
): OAuthClientRepository => {
  const web: OAuthClient = {
    id: CLIENTS.web.id,
    name: "skoop web",
    redirectUris: [`${origin}/callback`],
    allowedGrants: [...CLIENTS.web.grants],
    scopes: scopeEntities([...CLIENTS.web.scopes, ...OIDC_SCOPES]),
  };
  const cli: OAuthClient = {
    id: CLIENTS.cli.id,
    name: "skoop cli",
    secret: "file",
    redirectUris: [],
    allowedGrants: [...CLIENTS.cli.grants],
    scopes: scopeEntities(CLIENTS.cli.scopes),
  };
  const tv: OAuthClient = {
    id: CLIENTS.tv.id,
    name: "skoop tv",
    redirectUris: [],
    allowedGrants: [...CLIENTS.tv.grants],
    scopes: scopeEntities([...CLIENTS.tv.scopes, ...OIDC_SCOPES]),
  };
  return {
    getByIdentifier: async (id) => {
      if (id === web.id) return web;
      if (id === cli.id) return cli;
      if (id === tv.id) return tv;
      return thirdParty(id);
    },
    isClientValid: async (grant, client, clientSecret) => {
      if (!client.allowedGrants.includes(grant)) return false;
      if (client.id === cli.id) return clientSecret !== undefined && same(clientSecret, cliSecret);
      // CIMD §5: a public client that authenticates anyway is refused.
      return KNOWN_CLIENTS.has(client.id) || clientSecret === undefined;
    },
  };
};

// Requested scopes are narrowed to what the client may have and to what the
// user's role allows right now, so a new role shows up at the next refresh
// rather than the next login; `authenticate` applies a lower one before that.
const scopeRepo = (db: Db): OAuthScopeRepository => ({
  getAllByIdentifiers: async (names) => scopeEntities(names.filter((n) => isScope(n) || OIDC_SCOPES.includes(n))),
  finalize: async (requested, grant, client, userId) => {
    const offered = new Set(client.scopes.map((s) => s.name));
    if (grant === "client_credentials") return requested.filter((s) => offered.has(s.name));
    if (grant === EXCHANGE) return requested.filter((s) => s.name === "media:read");
    const asked = requested.filter((s) => offered.has(s.name));
    // /authorize validates before anyone is logged in; the code exchange
    // and every refresh come back here with the user.
    if (userId === undefined) return asked;
    const user = take(getActiveUser(db, Number(userId)));
    if (!user) throw OAuthException.accessDenied("unknown user");
    const allowed = new Set<string>([...scopesOf(user.role), ...OIDC_SCOPES]);
    return asked.filter((s) => allowed.has(s.name));
  },
});

const userRepo = (db: Db): OAuthUserRepository => ({
  getUserByCredentials: async (id) => {
    const u = take(getActiveUser(db, Number(id)));
    return u ? asUser(u) : undefined;
  },
});

const codeRepo = (db: Db, clients: OAuthClientRepository): OAuthAuthCodeRepository => ({
  issueAuthCode: (client, user, granted) => ({
    code: secret(),
    client,
    user,
    scopes: granted,
    expiresAt: new Date(Date.now() + 60_000),
  }),
  persist: async (c) => {
    if (!c.user) throw OAuthException.badRequest("authorization code without a user");
    take(
      insertCode(db, {
        code: c.code,
        clientId: c.client.id,
        userId: Number(c.user.id),
        scope: scopeString(c.scopes),
        redirectUri: c.redirectUri ?? null,
        codeChallenge: c.codeChallenge ?? null,
        codeChallengeMethod: c.codeChallengeMethod ?? null,
        nonce: c.nonce ?? null,
        authTime: c.authTime ?? null,
        maxAge: c.maxAge ?? null,
        expiresAt: instant(c.expiresAt),
      }),
    );
  },
  getByIdentifier: async (code) => {
    const row = take(getCode(db, code));
    if (!row) throw OAuthException.invalidGrant("unknown authorization code");
    // The row holds the hash; the library looks the code up again by what we return.
    const out: OAuthAuthCode = {
      code,
      client: await clients.getByIdentifier(row.clientId),
      user: asUser(row.user),
      scopes: scopeEntities(row.scope.split(" ").filter(Boolean)),
      redirectUri: row.redirectUri,
      codeChallenge: row.codeChallenge,
      codeChallengeMethod:
        row.codeChallengeMethod === "S256" || row.codeChallengeMethod === "plain" ? row.codeChallengeMethod : null,
      nonce: row.nonce,
      authTime: row.authTime,
      maxAge: row.maxAge,
      expiresAt: date(row.expiresAt),
    };
    return out;
  },
  isRevoked: async (code) => take(getCode(db, code))?.revokedAt != null,
  revoke: async (code) => take(revokeCode(db, code)),
});

const tokenRepo = (db: Db, clients: OAuthClientRepository, refreshTtl: Temporal.Duration): OAuthTokenRepository => ({
  issueToken: async (client, granted, user) => ({
    accessToken: secret(),
    accessTokenExpiresAt: new Date(),
    client,
    user,
    scopes: granted,
  }),
  persist: async (t) => {
    const kept = take(
      insertToken(db, {
        id: t.accessToken,
        refreshId: null,
        clientId: t.client.id,
        userId: t.user ? Number(t.user.id) : null,
        scope: scopeString(t.scopes),
        codeId: t.originatingAuthCodeId ?? null,
        accessExpiresAt: instant(t.accessTokenExpiresAt),
        refreshExpiresAt: null,
      }),
    );
    if (!kept) throw OAuthException.invalidGrant("signed out");
  },
  issueRefreshToken: async (t) => {
    const refreshId = secret();
    const expires = Temporal.Now.instant().toZonedDateTimeISO("UTC").add(refreshTtl).toInstant();
    take(setRefresh(db, t.accessToken, refreshId, expires));
    return { ...t, refreshToken: refreshId, refreshTokenExpiresAt: date(expires) };
  },
  revoke: async (t) => take(revokeToken(db, t.accessToken)),
  revokeDescendantsOf: async (codeId) => take(revokeFamily(db, codeId)),
  // A revoked refresh token presented again is a replay: the whole family goes.
  // RFC 6749 §5.2: a revoked grant is invalid_grant, which tells a client to
  // sign in again; the library's own answer would be invalid_request.
  isRefreshTokenRevoked: async (t) => {
    const row = t.refreshToken ? take(getTokenByRefresh(db, t.refreshToken)) : undefined;
    if (row?.revokedAt == null) return false;
    if (row.codeId) take(revokeFamily(db, row.codeId));
    throw OAuthException.invalidGrant("refresh token revoked");
  },
  getByRefreshToken: async (refreshId) => {
    const row = take(getTokenByRefresh(db, refreshId));
    if (!row) throw OAuthException.invalidGrant("unknown refresh token");
    const out: OAuthToken = {
      accessToken: row.id,
      accessTokenExpiresAt: date(row.accessExpiresAt),
      refreshToken: refreshId,
      refreshTokenExpiresAt: row.refreshExpiresAt ? date(row.refreshExpiresAt) : null,
      client: await clients.getByIdentifier(row.clientId),
      user: row.user ? asUser(row.user) : null,
      scopes: scopeEntities(row.scope.split(" ").filter(Boolean)),
      originatingAuthCodeId: row.codeId ?? undefined,
    };
    return out;
  },
});

// The TV's grant. It polls the token endpoint with the long code until
// someone has typed the short one on the web app (/oauth/device). The
// library wants `custom:` identifiers, so the RFC's grant_type is matched
// by hand; its error enum predates RFC 8628, so those three answers are a
// class of their own that /oauth/token turns into the RFC body.
class DevicePending extends Error {
  constructor(
    readonly error: "authorization_pending" | "slow_down" | "expired_token",
    readonly description: string,
  ) {
    super(description);
  }
}
const deviceError = (error: DevicePending["error"], description: string) => new DevicePending(error, description);
class DeviceCodeGrant extends CustomGrant {
  readonly identifier = "custom:device_code" as const;
  // validateClient only admits identifiers on this list, which the library
  // seeds with its own grants; a custom one has to add itself.
  protected override readonly supportedGrantTypes = [this.identifier];
  constructor(
    private readonly db: Db,
    ...rest: ConstructorParameters<typeof CustomGrant>
  ) {
    super(...rest);
  }
  override canRespondToAccessTokenRequest(req: RequestInterface) {
    return this.getRequestParameter("grant_type", req) === DEVICE_GRANT;
  }
  override async respondToAccessTokenRequest(req: RequestInterface, ttl: DateInterval) {
    // validateClient reads the identifier back out of the body; the
    // library's own grants rewrite it the same way.
    req.body.grant_type = this.identifier;
    const client = await this.validateClient(req);
    const deviceCode: unknown = this.getRequestParameter("device_code", req);
    if (typeof deviceCode !== "string") throw OAuthException.invalidParameter("device_code");
    const row = take(pollDeviceCode(this.db, deviceCode));
    if (!row || row.clientId !== client.id) throw OAuthException.invalidGrant("unknown device code");
    const now = Temporal.Now.instant();
    if (Temporal.Instant.compare(row.expiresAt, now) < 0) {
      take(deleteDeviceCode(this.db, deviceCode));
      throw deviceError("expired_token", "the code has expired; ask for a new one");
    }
    if (row.state === "denied") {
      take(deleteDeviceCode(this.db, deviceCode));
      throw OAuthException.accessDenied("the sign-in was declined");
    }
    if (row.lastPollAt && now.epochMilliseconds - row.lastPollAt.epochMilliseconds < DEVICE_INTERVAL_S * 1000)
      throw deviceError("slow_down", `poll every ${DEVICE_INTERVAL_S}s`);
    if (row.state === "pending" || !row.user)
      throw deviceError("authorization_pending", "waiting for the code to be entered");
    const user = asUser(row.user);
    const scopes = await this.scopeRepository.finalize(
      await this.validateScopes(row.scope.split(" ").filter(Boolean)),
      this.identifier,
      client,
      user.id,
    );
    // The code's hash is the token family, as an authorization code's is.
    const issued = await this.issueRefreshToken(
      await this.issueAccessToken(ttl, client, user, scopes, digest(deviceCode)),
      client,
    );
    take(deleteDeviceCode(this.db, deviceCode));
    take(setTokenDevice(this.db, issued.accessToken, row.device));
    if (row.device) take(revokeDeviceFamilies(this.db, row.user.id, client.id, row.device.id, digest(deviceCode)));
    return this.makeBearerTokenResponse(
      client,
      issued,
      scopes,
      await this.extraJwtFields(req, client, user, issued.originatingAuthCodeId),
    );
  }
}

type Server = { as: AuthorizationServer; verifier: AccessTokenVerifier; oidc: boolean };

const cookieHeader = (name: string, path: string, value: string, origin: string, maxAge: number) =>
  new Bun.Cookie(name, value, {
    path,
    httpOnly: true,
    sameSite: "lax",
    maxAge,
    secure: origin.startsWith("https:"),
  }).serialize();
const cookieOf = (req: Request, name = COOKIE) =>
  new Bun.CookieMap(req.headers.get("cookie") ?? "").get(name) ?? undefined;
const APP_COOKIES: [string, string][] = [
  [ACCESS_COOKIE, "/"],
  [REFRESH_COOKIE, TOKEN_PATH],
];
const CLEAR_ALL: [string, string][] = [[COOKIE, "/oauth"], ...APP_COOKIES];

// A browser can only cause a state change here from this origin; the cookie
// alone does not suffice.
const sameOrigin = (req: Request, origin: string) => {
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin" || site === "none";
  return req.headers.get("origin") === origin;
};

// The TV's own account of itself, all optional and RFC 8628-extra; `id` and
// `name` both present make a Device, anything less is no device.
// Six of the eight symbols: the last two are read off the TV, so the prompt alone cannot sign anything in.
const deviceAsk = (userCode: string, device: Device | null): DeviceAsk => ({
  code: userCode.slice(0, 6),
  ...(device ? { device } : {}),
});
const deviceOf = (body: Record<string, unknown>): Device | null => {
  const parsed = v.safeParse(Device, {
    id: body.device_id,
    name: body.device_name,
    ...(typeof body.device_model === "string" && body.device_model ? { model: body.device_model } : {}),
  });
  return parsed.success ? parsed.output : null;
};
// A LAN full of strangers could otherwise fill the table; a household never has this many TVs waiting.
const DEVICE_PENDING_MAX = 20;
// Nor would one address fill most of it, each code a prompt to every signed-in person.
const DEVICE_PENDING_PER_ADDRESS = 5;
// Deciding on one makes room for the next; this ends that too.
const DEVICE_ASKS_PER_ADDRESS = 20;
const json = (status: number, body: unknown, headers?: Record<string, string>) =>
  Response.json(body, { status, headers });
const oauthError = (e: unknown) => responseToVanilla(handleVanillaError(e));
// Who asked for a token, before any user is known: the form's client_id or
// Basic auth's user part (the CLI). Only ids this daemon issues are named.
const KNOWN_CLIENTS: ReadonlySet<string> = new Set(Object.values(CLIENTS).map((c) => c.id));
const noteClient = (req: Request, body: Record<string, unknown>): string | undefined => {
  const basic = /^Basic (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1];
  const id =
    typeof body.client_id === "string"
      ? body.client_id
      : basic && Buffer.from(basic, "base64").toString().split(":")[0];
  annotate({ "skoop.client": id && KNOWN_CLIENTS.has(id) ? id : "unknown" });
  return id || undefined;
};

// RFC 8707 resources, compared after the URL parser has lowercased scheme
// and host (the MCP spec asks servers to accept either case). The origin, as
// the root protected-resource metadata names it, is written without the
// slash the parser adds.
const resourceUris = (origin: string) => [origin, ...RESOURCES.map((r) => `${origin}/${r}`)];
const canonical = (uri: string) => {
  if (!URL.canParse(uri)) return uri;
  const u = new URL(uri);
  return u.href === `${u.origin}/` ? u.origin : u.href;
};
const invalidTarget = (origin: string) =>
  json(400, {
    error: "invalid_target",
    error_description: `resource must be one or more of ${resourceUris(origin).join(", ")}`,
  });
// Object.fromEntries keeps one of a repeated field, and resources repeat.
const resourcesIn = async (req: Request): Promise<string[]> =>
  (req.headers.get("content-type") ?? "").startsWith("application/x-www-form-urlencoded")
    ? new URLSearchParams(await req.clone().text()).getAll("resource").map(canonical)
    : [];
// A token with an audience is good only where it names, the origin naming
// every resource; one without is a first-party client's, good for the API alone.
const audienceAccepts = (aud: unknown, cid: unknown, origin: string, resource: Resource) => {
  const named = typeof aud === "string" ? [aud] : Array.isArray(aud) ? aud : undefined;
  return named === undefined
    ? resource === "api" && typeof cid === "string" && KNOWN_CLIENTS.has(cid)
    : named.includes(origin) || named.includes(`${origin}/${resource}`);
};
// RFC 6749 §3.1: a parameter appears at most once (RFC 8707 lets `resource`
// repeat). The library keeps the last of a repeated one and this file reads
// the first, so a request naming two clients is refused, not reconciled.
// One pass: anyone may send this, with as many names as fit.
const repeated = (params: URLSearchParams) => {
  const seen = new Set<string>();
  return [...params.keys()].find((k) => k !== "resource" && (seen.has(k) || !seen.add(k)));
};
const invalidRequest = (description: string) => json(400, { error: "invalid_request", error_description: description });
const FORM_BYTES = 64 * 1024;
// A form's text, or why not.
const formText = async (req: Request): Promise<string | Response> => {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/x-www-form-urlencoded"))
    return invalidRequest("expected an application/x-www-form-urlencoded body");
  return (await bodyWithin(req, FORM_BYTES))?.toString() ?? invalidRequest("body too large");
};
// The token-side endpoints take a form (RFC 6749 §4.1.3, RFC 7009 §2.1,
// RFC 8628 §3.1). The library also reads JSON, where a field can be an array
// this file sees as absent and the library as its first element.
const formOnly = async (req: Request): Promise<Response | undefined> => {
  const text = await formText(req.clone());
  if (text instanceof Response) {
    if (req.body) void req.body.cancel().catch(() => {});
    return text;
  }
  const twice = repeated(new URLSearchParams(text)) ?? repeated(new URL(req.url).searchParams);
  return twice ? invalidRequest(`${twice} given more than once`) : undefined;
};
// What a grant reaches, for the consent page.
const reachedBy = (resource: string[], origin: string): Resource[] =>
  RESOURCES.filter((r) => resource.includes(origin) || resource.includes(`${origin}/${r}`));
// The audience is the server's to set from the grant, never the client's to ask for.
const CLIENT_AUDIENCE = new Set(["aud", "audience", "resource"]);
const withoutAudience = (fields: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(fields).filter(([k]) => !CLIENT_AUDIENCE.has(k)));
// RFC 9207: an authorization response names its issuer. Appended to the
// string, so the client's own query comes back as it registered it.
const withParams = (uri: string, params: Record<string, string>) =>
  `${uri}${uri.includes("?") ? "&" : "?"}${new URLSearchParams(params)}`;

export const oauth = ({ db, config, key, cliSecret: cliPass, setupFile, onDevicePending }: OAuthDeps) => {
  const jwt = new JwtService({ key });
  // The library stamps access tokens `typ: at+jwt` only with `oidc` on, yet
  // its verifier accepts nothing else; `oidc` needs an https issuer, so on a
  // plain-HTTP LAN origin the header is added here. Nothing else is signed
  // there: codes and refresh tokens are opaque, id_tokens need `oidc`.
  const atJwt: JwtInterface = {
    verify: (t, o) => jwt.verify(t, o),
    decode: (t) => jwt.decode(t),
    getKeySet: () => jwt.getKeySet(),
    sign: (payload, o) => jwt.sign(payload, { ...o, header: { typ: "at+jwt", alg: "RS256", ...o?.header } }),
  };
  const servers = new Map<string, Server>();
  // A host that is not ours is refused before anything else looks at the
  // request; that is what keeps DNS rebinding from serving the app under an
  // attacker's origin.
  const origins = config.daemon.origins;
  const at = (req: Request): string | undefined => {
    const origin = originOf(req, origins !== undefined);
    return origins === undefined || origins.includes(origin) || isOwnOrigin(config, origin) ? origin : undefined;
  };
  const refused = () => json(400, { error: "unknown origin; list it under daemon.origins" });
  const callerAddress = (req: Request, srv: Bun.Server<unknown>) =>
    addressOf(req, srv.requestIP(req)?.address, origins !== undefined);
  // Login and setup-code failures share the per-address count.
  const failedNames = failureWindow(NAME_FAILURES, LOGIN_WINDOW_MS, THROTTLED_KEYS);
  const failedAddresses = failureWindow(ADDRESS_FAILURES, LOGIN_WINDOW_MS, THROTTLED_KEYS);
  // A code is pending at most DEVICE_TTL, so the codes an address asked for
  // within it bound how many it has pending.
  const deviceAsks = failureWindow(DEVICE_ASKS_PER_ADDRESS, DEVICE_TTL.total("milliseconds"), THROTTLED_KEYS);
  // User code → the address that asked for it, for the codes still waiting.
  const deviceAskers = new Map<string, string>();
  // Apart from the passwords' count: a provider in trouble must not lock those out.
  const failedOidc = failureWindow(ADDRESS_FAILURES, LOGIN_WINDOW_MS, THROTTLED_KEYS);
  const warnedOidc = failureWindow(ADDRESS_FAILURES, LOGIN_WINDOW_MS, THROTTLED_KEYS);
  // Of its own, or a stranger's junk would take the reasons of failed sign-ins out of the log.
  const warnedLogouts = failureWindow(ADDRESS_FAILURES, LOGIN_WINDOW_MS, THROTTLED_KEYS);
  const spentStates = failureWindow(1, PENDING_TTL_S * 1000, THROTTLED_KEYS);
  const seenLogouts = failureWindow(1, (LOGOUT_AGE_S + 60) * 1000, THROTTLED_KEYS);
  // When the provider ended what, by `sid` or a person's `sub`, for as long as a
  // sign-in from before it could still be on its way here.
  const ended = new Map<string, { at: number; subject?: string }>();
  const markEnded = ({ sid, subject }: OidcLogout) => {
    const now = Date.now();
    for (const [k, e] of ended) if (now - e.at > (PENDING_TTL_S + OIDC_ANSWER_S) * 1000) ended.delete(k);
    ended.set(sid === undefined ? `sub ${subject}` : `sid ${sid}`, { at: now, subject });
  };
  const endedSince = (begun: number, { sid, subject }: OidcIdentity): boolean => {
    const session = sid === null ? undefined : ended.get(`sid ${sid}`);
    const hits = [
      session?.subject === undefined || session.subject === subject ? session : undefined,
      ended.get(`sub ${subject}`),
    ];
    return hits.some((e) => e !== undefined && e.at >= begun);
  };
  const registrations = failureWindow(REGISTRATIONS_PER_ADDRESS, REGISTRATION_WINDOW_MS, THROTTLED_KEYS);
  const accessTtl = new DateInterval(`${config.auth.access_minutes.total("minutes")}m`);
  // Issued at start while there is no owner; claiming consumes it. Five misses rotate
  // it, which caps guessing at 5 per code and keeps 8 symbols enough.
  const state = { setup: take(hasOwner(db)) ? undefined : setupCode(), misses: 0 };
  const CLAIM_MISSES = 5;
  // The file lets `skoop claim` show the code without reading this log, and
  // the desktop app read it once /health answers. Written synchronously, so
  // no response (a 403 that rotated it included) is served before it is
  // current. The CLI may also create the owner straight in the database, so
  // the database, not `state.setup`, says whether the install is still claimable.
  const unclaimed = () => !take(hasOwner(db));
  const setSetup = (code: string | undefined) => {
    state.setup = code;
    if (!setupFile) return;
    attempt("setup code", () =>
      code ? writeFileSync(setupFile, `${code}\n`, { mode: 0o600 }) : rmSync(setupFile, { force: true }),
    ).mapErr((f) => log.warn("setup code file not written", { file: setupFile, err: f.message }));
  };
  setSetup(state.setup);
  // The refusal of a code that does not match, counting the miss (or a 429 for
  // an address over its limit); undefined when it does.
  const wrongCode = (raw: string, address: string): Response | undefined => {
    const wait = failedAddresses.retryAfter(address);
    if (wait !== undefined) return throttled(wait);
    if (!unclaimed()) return json(409, { error: "already claimed" });
    const expected = state.setup;
    const given = normalizeSetupCode(raw);
    if (expected && given.length === SETUP_CODE_LENGTH && timingSafeEqual(Buffer.from(given), Buffer.from(expected)))
      return undefined;
    failedAddresses.fail(address);
    if (expected && ++state.misses >= CLAIM_MISSES) {
      const next = setupCode();
      setSetup(next);
      state.misses = 0;
      log.warn(`setup code rotated after ${CLAIM_MISSES} wrong attempts`, { code: formatSetupCode(next) });
      return json(403, { error: "setup code does not match; too many attempts, a new code is in the daemon's log" });
    }
    return json(403, { error: "setup code does not match" });
  };

  // Third-party clients by client_id: a registered one from its row, any
  // other from its metadata document. A document is fetched for a signed-in
  // person starting an authorization, and otherwise only for a client that
  // holds a code or token: the token and revoke endpoints answer anyone, and
  // must not fetch every URL handed to them.
  const documents = new Map<string, { client: OAuthClient; expiresAt: number }>();
  const thirdParty = async (id: string, origin: string, unknown = false): Promise<OAuthClient> => {
    if (isRegistered(id)) {
      const row = take(getRegisteredClient(db, id));
      if (!row) throw OAuthException.invalidClient("no client is registered with that client_id");
      return {
        id,
        name: row.name ?? new URL(row.redirectUris[0] ?? origin).host,
        redirectUris: row.redirectUris,
        allowedGrants: ["authorization_code", "refresh_token"],
        scopes: scopeEntities(CIMD_SCOPES),
      };
    }
    const cached = documents.get(id);
    if (cached && cached.expiresAt > Date.now()) return cached.client;
    if (!isClientIdUrl(id))
      throw OAuthException.invalidClient(
        URL.canParse(id) ? "a client_id URL must be https, with a path, in normal form" : undefined,
      );
    // CIMD §10.1: a client_id on this server could be mistaken for one of its own resources.
    if (new URL(id).origin === origin) throw OAuthException.invalidClient("a client_id cannot be on this server");
    if (!unknown && !take(hasGrant(db, id))) throw OAuthException.invalidClient("start with an authorization request");
    const doc = (await clientMetadata(id)).match(
      (d) => d,
      (f) => {
        log.failure(f);
        throw OAuthException.invalidClient(`client metadata document: ${f.message}`);
      },
    );
    const client: OAuthClient = {
      id,
      name: doc.name ?? new URL(id).host,
      redirectUris: doc.redirectUris,
      allowedGrants: doc.grants,
      scopes: scopeEntities(CIMD_SCOPES),
    };
    if (documents.size >= DOCUMENTS_MAX) documents.clear();
    documents.set(id, { client, expiresAt: doc.expiresAt });
    return client;
  };

  const { oidc: sso } = config.auth;
  const provider = sso && oidcProvider(sso);
  const scimRole = scimRoleOf(config);
  const { pack: packed, unpack: pendingIn } = pendingCookies(key);
  if (sso) {
    redact(sso.client_secret);
    if (sso.allow_http)
      log.warn("auth.oidc.allow_http is on: anyone on the network can read a sign-in on plain http and take it over");
    if (!origins)
      log.warn(
        "auth.oidc without daemon.origins: list the https address people use, or a proxy in front hides it from Skoop",
      );
    else if (!sso.allow_http && !origins.some(isSecureUrl))
      log.warn("auth.oidc is off for everyone: no address in daemon.origins is https", { origins });
  }

  // One server per origin: the issuer is the origin, so tokens minted on
  // localhost do not verify on the LAN name and vice versa.
  const server = (issuer: string): Server => {
    const cached = servers.get(issuer);
    if (cached) return cached;
    const oidc = isSecureUrl(issuer);
    const options: AuthorizationServerOptions = {
      ...DEFAULT_AUTHORIZATION_SERVER_OPTIONS,
      issuer,
      useOpaqueAuthorizationCodes: true,
      useOpaqueRefreshTokens: true,
      // Browsers withhold crypto.subtle on plain-HTTP LAN origins, so the SPA
      // cannot hash its verifier there; the transport is already in clear.
      requiresS256: oidc,
      logger: { log: (...a: unknown[]) => log.debug("oauth", { detail: a.map(String).join(" ") }) },
      ...(oidc && {
        oidc: {
          authorizationEndpoint: `${issuer}/oauth/authorize`,
          tokenEndpoint: `${issuer}/oauth/token`,
          userinfoEndpoint: `${issuer}/oauth/userinfo`,
          jwksUri: `${issuer}/oauth/jwks`,
          getUserClaims: async (sub: string) => {
            const u = take(getActiveUser(db, Number(sub)));
            return u ? { sub, name: u.name, preferred_username: u.name, role: u.role } : { sub };
          },
          metadata: {
            scopes_supported: [...OIDC_SCOPES, ...SCOPES],
            code_challenge_methods_supported: ["S256"],
            device_authorization_endpoint: `${issuer}/oauth/device_authorization`,
            registration_endpoint: `${issuer}/oauth/register`,
            client_id_metadata_document_supported: true,
            authorization_response_iss_parameter_supported: true,
          },
        },
      }),
    };
    const clientsOf = clientRepo(issuer, cliPass, (id) => thirdParty(id, issuer));
    const verifier = new AccessTokenVerifier(jwt, options);
    // A player trades its short access token for a long, media-only one to
    // put in stream URLs (<video> and HLS segment lists cannot send headers).
    const exchange = async ({ subjectToken, scopes: asked }: { subjectToken: string; scopes: OAuthScope[] }) => {
      const payload = await verifier.verify(subjectToken).catch(() => undefined);
      // A media-only token must not renew itself: the subject has to be a real
      // session token of a first-party client, which carries no audience. A
      // third-party token would come out a 12-hour one that outlives revoking it.
      if (
        !payload ||
        payload.aud !== undefined ||
        !audienceAccepts(payload.aud, payload.cid, issuer, "api") ||
        typeof payload.scope !== "string" ||
        !hasScope(payload.scope, "media:read") ||
        !hasScope(payload.scope, "library:read") ||
        !payload.sub
      )
        throw OAuthException.invalidGrant("subject token cannot read media");
      // Checked here too: what it is traded for no longer belongs to the sign-in.
      if (typeof payload.jti !== "string" || !take(isSignInLive(db, payload.jti)))
        throw OAuthException.invalidGrant("subject token revoked");
      if (asked.some((s) => s.name !== "media:read"))
        throw OAuthException.invalidScope("only media:read can be exchanged");
      const u = take(getActiveUser(db, Number(payload.sub)));
      // Without a user the library would mint a token for nobody.
      if (!u) throw OAuthException.invalidGrant("subject token's user is gone or turned off");
      return asUser(u);
    };
    const tokens = tokenRepo(db, clientsOf, config.auth.refresh_days);
    const scopes = scopeRepo(db);
    const signer = oidc ? jwt : atJwt;
    const as = new AuthorizationServer(clientsOf, tokens, scopes, signer, options);
    as.enableGrantTypes(
      [{ grant: new DeviceCodeGrant(db, clientsOf, tokens, scopes, signer, options) }, accessTtl],
      ["client_credentials", accessTtl],
      ["refresh_token", accessTtl],
      [
        {
          grant: "authorization_code",
          userRepository: userRepo(db),
          authCodeRepository: codeRepo(db, clientsOf),
          authCodeTTL: new DateInterval("1m"),
        },
        accessTtl,
      ],
      [
        { grant: EXCHANGE, processTokenExchange: exchange },
        new DateInterval(`${config.auth.media_hours.total("hours")}h`),
      ],
    );
    const built = { as, verifier, oidc };
    // Origin comes from the Host header; a cold cache just rebuilds.
    if (servers.size >= 16) servers.clear();
    servers.set(issuer, built);
    return built;
  };

  const sessionOf = (req: Request): (Session & { user: User }) | undefined => {
    const raw = cookieOf(req);
    return raw ? take(getSession(db, raw)) : undefined;
  };
  const sessionUser = (req: Request): User | undefined => sessionOf(req)?.user;
  const authTime = (s: Session) => Math.floor(s.createdAt.epochMilliseconds / 1000);
  const sessionTtl = config.auth.session_days;
  const withSession = (raw: string, origin: string, headers: Headers = new Headers()) => {
    headers.append("Set-Cookie", cookieHeader(COOKIE, "/oauth", raw, origin, sessionTtl.total("seconds")));
    return headers;
  };
  const login = (user: User, origin: string, headers?: Headers, from?: ProviderSession) =>
    withSession(take(createSession(db, user.id, sessionTtl, from)), origin, headers);
  // Stamps a new code with the sign-in it comes from. One whose sign-in ended
  // meanwhile is never handed out.
  const stampCode = (redirect: string, session: Session, resource?: string) => {
    const code = new URL(redirect).searchParams.get("code") ?? "";
    const { issuer, sid } = session;
    const stamped = inSession(db, session, () => annotateCode(db, code, { issuer, sid, resource }).map(() => true));
    if (take(stamped)) return;
    take(revokeCode(db, code));
    throw OAuthException.accessDenied("signed out");
  };

  const via =
    (handler: (as: AuthorizationServer, req: Request, origin: string, srv: Bun.Server<unknown>) => Promise<Response>) =>
    (req: Request, srv: Bun.Server<unknown>) => {
      const origin = at(req);
      if (!origin) return refused();
      return handler(server(origin).as, req, origin, srv).catch(oauthError);
    };

  // A third-party authorization request, checked alike at each of its steps
  // (authorize, the consent page, the decision): the client's document and
  // redirect URI, S256 PKCE on every origin (the plain-HTTP exception is the
  // web app's), and at least one of this server's resources. The redirect URI
  // must be named: left out, the library fills in a sole registered one and
  // stores it with the code, then wants it back from a client that never sent
  // it, so the code could not be redeemed.
  const thirdPartyRequest = async (
    as: AuthorizationServer,
    search: string,
    origin: string,
  ): Promise<{ auth: AuthorizationRequest; resource: string[] } | Response> => {
    const params = new URLSearchParams(search);
    const twice = repeated(params);
    if (twice) return invalidRequest(`${twice} given more than once`);
    if (!params.get("redirect_uri")) return invalidRequest("redirect_uri is required");
    await thirdParty(params.get("client_id") ?? "", origin, true);
    const auth = await as.validateAuthorizationRequest(new OAuthRequest({ query: Object.fromEntries(params) }));
    if (!auth.codeChallenge || auth.codeChallengeMethod !== "S256")
      throw OAuthException.invalidParameter("code_challenge_method", "Must be `S256`");
    const asked = params.getAll("resource").map(canonical);
    const known = resourceUris(origin);
    return asked.length > 0 && asked.every((r) => known.includes(r))
      ? { auth, resource: [...new Set(asked)] }
      : invalidTarget(origin);
  };
  // Where a provider sign-in goes on to: an authorization on this server, or the start page.
  const backOf = (raw: string, origin: string): string => {
    const u = URL.canParse(raw, origin) ? new URL(raw, origin) : undefined;
    return u?.origin === origin && u.pathname === "/oauth/authorize" ? u.pathname + u.search : "/";
  };
  const moved = (to: string, headers: Headers = new Headers()) => {
    headers.set("Location", to);
    headers.set("Cache-Control", "no-store");
    return new Response(null, { status: 302, headers });
  };
  const keepAttempt = (req: Request, origin: string, headers: Headers, asked: Omit<Pending, "at">) => {
    const held = [...new Bun.CookieMap(req.headers.get("cookie") ?? "")]
      .filter(([name]) => PENDING_NAME.test(name))
      .map(([name, value]) => ({ name, at: pendingIn(value)?.at ?? 0 }))
      .toSorted((a, b) => b.at - a.at);
    for (const { name } of held.slice(PENDING_MAX - 1))
      headers.append("Set-Cookie", cookieHeader(name, OIDC_PATH, "", origin, 0));
    const kept = { ...asked, at: Date.now() };
    const whole = packed(kept);
    const value = whole.length <= PENDING_BYTES ? whole : packed({ ...kept, back: "/" });
    const name = pendingName(asked.state) ?? PENDING_COOKIE;
    headers.append("Set-Cookie", cookieHeader(name, OIDC_PATH, value, origin, PENDING_TTL_S));
  };
  // Whether this is the user's password, counted with the login page's misses.
  const passwordOf = async (
    user: User,
    given: string | undefined,
    address: string,
  ): Promise<"right" | "wrong" | number> => {
    if (user.passwordHash === null) return "right";
    const name = user.name.toLowerCase();
    const wait = Math.max(failedNames.retryAfter(name) ?? 0, failedAddresses.retryAfter(address) ?? 0);
    if (wait > 0) return wait;
    failedNames.fail(name);
    failedAddresses.fail(address);
    if (!(await verifyPassword(given ?? "", user.passwordHash))) return "wrong";
    failedNames.clear(name);
    failedAddresses.forgive(address);
    return "right";
  };
  // What linking and unlinking share: from this page, by someone signed in, who
  // proves it is them with their password. It ends in what the page is told.
  type OwnStep = {
    req: Request;
    origin: string;
    session: Session & { user: User };
    provider: NonNullable<typeof provider>;
    issuer: string;
    no: (status: number, code: LinkError, why: string, headers?: Record<string, string>) => Response;
  };
  const onOwnAccount =
    (step: (s: OwnStep) => Promise<Response>) =>
    async (req: Request, srv: Bun.Server<unknown>): Promise<Response> => {
      const origin = at(req);
      if (!origin) return refused();
      if (!sso || !provider) return json(404, { error: "sign-in at a provider is not set up" });
      if (!sameOrigin(req, origin)) return json(403, { error: "cross-origin change refused" });
      const session = sessionOf(req);
      const no: OwnStep["no"] = (status, code, why, headers) => {
        log.warn("link refused", { "user.name": session?.user.name, issuer: sso.issuer, code, why });
        return json(status, { error: why, code }, headers);
      };
      if (!signsInAt(sso, origin)) return no(403, "insecure", `${origin} is not https`);
      if (!session) return json(401, { error: "sign in" });
      const body = v.safeParse(ProviderLinkAsk, await req.json().catch(() => undefined));
      if (!body.success) return json(400, { error: "password expected" });
      const checked = await passwordOf(session.user, body.output.password, callerAddress(req, srv));
      if (checked === "wrong") return no(403, "password", "wrong password");
      if (checked !== "right")
        return no(429, "throttled", "too many failed attempts", { "Retry-After": String(checked) });
      srv.timeout(req, OIDC_ANSWER_S);
      return step({ req, origin, session, provider, issuer: sso.issuer, no });
    };
  // What the start and the callback of a provider sign-in share. The attempt a
  // callback names is over whatever comes of it, so its cookie goes with every
  // answer. A refusal ends on the login page, with a code for the page and the
  // reason in the log: as a warning, until an address has had its share of those.
  type OidcStep = {
    req: Request;
    origin: string;
    address: string;
    provider: NonNullable<typeof provider>;
    pending?: Pending;
    // Checked here, as the query and the cookie are both the browser's to write.
    back: string;
    headers: Headers;
    refuse: (code: LinkError, why: string, who?: Fields) => Response;
  };
  const atProvider =
    (step: (s: OidcStep) => Promise<Response>) =>
    async (req: Request, srv: Bun.Server<unknown>): Promise<Response> => {
      const origin = at(req);
      if (!origin) return refused();
      if (!sso || !provider) return json(404, { error: "sign-in at a provider is not set up" });
      const address = callerAddress(req, srv);
      const { searchParams } = urlOf(req);
      const name = pendingName(searchParams.get("state") ?? "");
      const raw = name && cookieOf(req, name);
      const pending = pendingIn(raw);
      const back = backOf(pending?.back ?? searchParams.get("return") ?? "/", origin);
      const headers = new Headers();
      if (name && raw) headers.append("Set-Cookie", cookieHeader(name, OIDC_PATH, "", origin, 0));
      const linking = pending?.link !== undefined;
      const refuse = (code: LinkError, why: string, who: Fields = {}) => {
        const level = warnedOidc.retryAfter(address) === undefined ? "warn" : "debug";
        warnedOidc.fail(address);
        log[level](linking ? "link refused" : "login refused", { issuer: sso.issuer, ...who, code, why, address });
        return moved(
          linking
            ? `${LINK_PATH}?${new URLSearchParams({ link: code })}`
            : `/login?${new URLSearchParams({ error: code, ...(back === "/" ? {} : { return: back }) })}`,
          headers,
        );
      };
      if (failedOidc.retryAfter(address) !== undefined) return refuse("throttled", "too many failures");
      if (!signsInAt(sso, origin))
        return refuse("insecure", `${origin} is not https; use an https address, listed in daemon.origins`);
      srv.timeout(req, OIDC_ANSWER_S);
      return step({ req, origin, address, provider, pending, back, headers, refuse });
    };
  const redirectOf = (res: OAuthResponse) => responseToVanilla(res).headers.get("location") ?? "";

  // The token's audience for a third-party client (RFC 8707 §2.2): the
  // grant's resources, or the part of them the request names. A code or
  // refresh token that is not this client's is refused here, before the
  // client's document would be fetched for it.
  const audienceOf = (
    grant: unknown,
    body: Record<string, unknown>,
    clientId: string,
    asked: string[],
    origin: string,
  ): string[] | Response => {
    const row =
      grant === "authorization_code" && typeof body.code === "string"
        ? take(getCode(db, body.code))
        : grant === "refresh_token" && typeof body.refresh_token === "string"
          ? take(getTokenByRefresh(db, body.refresh_token))
          : undefined;
    if (row?.clientId !== clientId)
      return json(400, { error: "invalid_grant", error_description: "no such code or refresh token for this client" });
    const granted = (row.resource ?? "").split(" ").filter(Boolean);
    // A grant for the origin may be narrowed to one of the resources under it.
    const covered = (r: string) =>
      granted.includes(r) || (granted.includes(origin) && resourceUris(origin).includes(r));
    // A third-party token without an audience would pass for a first-party one.
    if (granted.length === 0 || !asked.every(covered)) return invalidTarget(origin);
    return asked.length > 0 ? [...new Set(asked)] : granted;
  };

  const routes = {
    // GET: the SPA lands here from its PKCE start. A live login session turns
    // straight into a code; otherwise the login page takes over and returns.
    // A third-party client goes to the consent page instead, and is looked up
    // only once someone is signed in.
    "/oauth/authorize": {
      GET: via(async (as, req, origin) => {
        const url = new URL(req.url);
        const twice = repeated(url.searchParams);
        if (twice) return invalidRequest(`${twice} given more than once`);
        const session = sessionOf(req);
        const toLogin = () => {
          const back = new URL("/login", origin);
          back.searchParams.set("return", url.pathname + url.search);
          return Response.redirect(back.toString(), 302);
        };
        if (isThirdParty(url.searchParams.get("client_id") ?? "")) {
          if (!session) return toLogin();
          const asked = await thirdPartyRequest(as, url.search, origin);
          return asked instanceof Response ? asked : Response.redirect(`${origin}${CONSENT_PATH}${url.search}`, 302);
        }
        const auth = await as.validateAuthorizationRequest(await requestFromVanilla(req));
        // Only the web app is approved without asking, and only on its own
        // page: the library lets a loopback redirect take any port (RFC 8252
        // §7.3), which would hand the code to any program on this machine.
        if (auth.client.id !== CLIENTS.web.id) throw OAuthException.invalidClient();
        if (auth.redirectUri !== `${origin}/callback`)
          throw OAuthException.invalidParameter("redirect_uri", "Must be this origin's /callback");
        if (!session) return toLogin();
        auth.user = asUser(session.user);
        auth.isAuthorizationApproved = true;
        auth.authTime = authTime(session);
        const code = redirectOf(await as.completeAuthorizationRequest(auth));
        stampCode(code, session);
        return Response.redirect(withParams(code, { iss: origin }), 302);
      }),
    },
    // The consent page's two calls. Both need the login session, the decision
    // from this origin as at /oauth/device; the authorization request is
    // checked again each time, so the page carries nothing the server trusts.
    "/oauth/consent": {
      GET: via(async (as, req, origin) => {
        const user = sessionUser(req);
        if (!user) return json(401, { error: "sign in" });
        const asked = await thirdPartyRequest(as, new URL(req.url).search, origin);
        if (asked instanceof Response) return asked;
        const role = new Set<string>(scopesOf(user.role));
        const redirect = new URL(asked.auth.redirectUri ?? "");
        const scopes = asked.auth.scopes
          .map((s) => s.name)
          .filter(isScope)
          .filter((s) => role.has(s));
        const verified = isClientIdUrl(asked.auth.client.id);
        return json(200, {
          name: asked.auth.client.name,
          verified,
          clientHost: verified ? new URL(asked.auth.client.id).host : "",
          redirectHost: redirect.host,
          loopback: redirect.protocol === "http:" && isSecureUrl(redirect.href),
          scopes,
          resources: reachedBy(asked.resource, origin),
          groups: SCOPE_GROUPS.map((g) => ({
            name: g.name,
            scopes: g.scopes.filter((s) => scopes.includes(s)),
          })).filter((g) => g.scopes.length > 0),
        } satisfies ConsentView);
      }),
      POST: via(async (as, req, origin) => {
        if (!sameOrigin(req, origin)) return json(403, { error: "cross-origin approval refused" });
        const session = sessionOf(req);
        if (!session) return json(401, { error: "sign in" });
        const { user } = session;
        const body = v.safeParse(ConsentDecision, await req.json().catch(() => undefined));
        if (!body.success) return json(400, { error: "request and approve expected" });
        const asked = await thirdPartyRequest(as, body.output.request, origin);
        if (asked instanceof Response) return asked;
        const { auth, resource } = asked;
        const fields = { "user.name": user.name, client: auth.client.id };
        if (!body.output.approve) {
          log.info("consent declined", fields);
          const denied = { error: "access_denied", ...(auth.state ? { state: auth.state } : {}), iss: origin };
          return json(200, { redirect: withParams(auth.redirectUri ?? "", denied) } satisfies ConsentRedirect);
        }
        if (body.output.scopes === undefined) return json(400, { error: "an approval names the scopes it grants" });
        // The code carries these scopes; the token exchange narrows them to the role again.
        const chosen = new Set<string>(body.output.scopes);
        const role = new Set<string>(scopesOf(user.role));
        auth.scopes = auth.scopes.filter((s) => chosen.has(s.name) && role.has(s.name));
        auth.user = asUser(user);
        auth.isAuthorizationApproved = true;
        auth.authTime = authTime(session);
        const code = redirectOf(await as.completeAuthorizationRequest(auth));
        // The library issues the code without its resources; the client has
        // not seen it yet, so nothing can redeem it before they are set.
        stampCode(code, session, resource.join(" "));
        if (isRegistered(auth.client.id)) take(markClientUsed(db, auth.client.id));
        log.info("consent", { ...fields, scope: scopeString(auth.scopes) });
        return json(200, { redirect: withParams(code, { iss: origin }) } satisfies ConsentRedirect);
      }),
    },
    // From its own page the web app gets no tokens in the body: the access
    // and refresh tokens are set as httpOnly cookies (the refresh one scoped
    // to this path) and read back from the jar on the refresh and exchange
    // grants. So the page cannot leak what it never held, and <img>, <video>
    // and EventSource authenticate like any fetch. Every other caller gets
    // the RFC 6749 body.
    "/oauth/token": crossOrigin({
      POST: via(async (as, req, origin) => {
        const malformed = await formOnly(req);
        if (malformed) return malformed;
        const resources = await resourcesIn(req);
        const raw = await requestFromVanilla(req);
        const clientId = noteClient(req, raw.body);
        const grant: unknown = raw.body.grant_type;
        // The library copies a request's `aud`/`audience` into the token; the
        // only audience set here is a third-party grant's.
        const aud =
          clientId === undefined || KNOWN_CLIENTS.has(clientId)
            ? undefined
            : audienceOf(grant, raw.body, clientId, resources, origin);
        if (aud instanceof Response) return aud;
        const fromPage = raw.body.client_id === CLIENTS.web.id && sameOrigin(req, origin);
        const jar = (field: string, cookie: string) =>
          fromPage && raw.body[field] === undefined ? { [field]: cookieOf(req, cookie) } : {};
        const oreq = new OAuthRequest({
          headers: raw.headers,
          query: withoutAudience(raw.query),
          body: {
            ...withoutAudience(raw.body),
            ...(aud === undefined ? {} : { aud }),
            ...(grant === "refresh_token" ? jar("refresh_token", REFRESH_COOKIE) : {}),
            ...(grant === EXCHANGE ? jar("subject_token", ACCESS_COOKIE) : {}),
          },
        });
        const res = await as.respondToAccessTokenRequest(oreq).catch((e: unknown) => {
          if (!(e instanceof DevicePending)) throw e;
          return new OAuthResponse({
            status: 400,
            headers: { "content-type": "application/json" },
            body: { error: e.error, error_description: e.description },
          });
        });
        const session = grant === "authorization_code" || grant === "refresh_token";
        if (!fromPage || !session || res.status !== 200) return responseToVanilla(res);
        const { access_token, refresh_token, ...body } = res.body;
        const out = responseToVanilla(new OAuthResponse({ status: res.status, headers: res.headers, body }));
        out.headers.append(
          "Set-Cookie",
          cookieHeader(ACCESS_COOKIE, "/", String(access_token), origin, Number(body.expires_in)),
        );
        if (typeof refresh_token === "string")
          out.headers.append(
            "Set-Cookie",
            cookieHeader(REFRESH_COOKIE, TOKEN_PATH, refresh_token, origin, config.auth.refresh_days.total("seconds")),
          );
        return out;
      }),
    }),
    // RFC 7591: a public client, an MCP desktop app say, registers itself and
    // is from then on a third-party client like a CIMD one, its consent page
    // marked unverified. Every attempt counts toward the address's limit, so
    // a refused body is no cheaper way to probe.
    "/oauth/register": crossOrigin({
      POST: via(async (_as, req, _origin, srv) => {
        const address = callerAddress(req, srv);
        const wait = registrations.retryAfter(address);
        if (wait !== undefined)
          return throttled(wait, {
            error: "too_many_requests",
            error_description: "too many registrations from this address; try again later",
          });
        registrations.fail(address);
        const metadataError = (description: string, error = "invalid_client_metadata") =>
          json(400, { error, error_description: description });
        if (!(req.headers.get("content-type") ?? "").startsWith("application/json"))
          return metadataError("expected an application/json body");
        if (Number(req.headers.get("content-length") ?? 0) > REGISTRATION_BYTES)
          return metadataError("the registration is over 16 kB");
        const text = await req.text();
        if (text.length > REGISTRATION_BYTES) return metadataError("the registration is over 16 kB");
        const parsed = v.safeParse(ClientRegistration, parseJson(text).unwrapOr(undefined));
        if (!parsed.success) {
          const issue = parsed.issues[0];
          const field = v.getDotPath(issue)?.split(".")[0];
          return metadataError(
            field ? `${field}: ${issue.message}` : "expected a JSON object of client metadata",
            field === "redirect_uris" ? "invalid_redirect_uri" : "invalid_client_metadata",
          );
        }
        const meta = parsed.output;
        const id = `${REGISTERED_PREFIX}${secret(16)}`;
        const name = meta.client_name || null;
        const stored = take(
          registerClient(
            db,
            {
              id,
              name,
              redirectUris: meta.redirect_uris,
              clientUri: meta.client_uri ?? null,
              logoUri: meta.logo_uri ?? null,
            },
            REGISTERED_MAX,
          ),
        );
        if (!stored) {
          log.warn("client registration refused: the table is full", { address });
          return json(
            503,
            { error: "temporarily_unavailable", error_description: "too many registered clients; try again later" },
            { "Retry-After": String(REGISTRATION_WINDOW_MS / 1000) },
          );
        }
        log.info("client registered", { client: id, name: name ?? "", address });
        return json(
          201,
          {
            client_id: id,
            client_id_issued_at: Math.floor(Date.now() / 1000),
            redirect_uris: meta.redirect_uris,
            token_endpoint_auth_method: "none",
            // Whatever it asked for, a registered client may refresh, as a CIMD one may.
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            ...(name ? { client_name: name } : {}),
            ...(meta.client_uri ? { client_uri: meta.client_uri } : {}),
            ...(meta.logo_uri ? { logo_uri: meta.logo_uri } : {}),
          },
          { "Cache-Control": "no-store" },
        );
      }),
    }),
    "/oauth/revoke": crossOrigin({
      POST: via(
        async (as, req) => (await formOnly(req)) ?? responseToVanilla(await as.revoke(await requestFromVanilla(req))),
      ),
    }),
    "/oauth/jwks": crossOrigin({ GET: via(async (as) => responseToVanilla(as.jwks())) }),
    "/oauth/userinfo": {
      GET: via(async (as, req) => responseToVanilla(await as.userInfo(await requestFromVanilla(req)))),
    },
    "/.well-known/openid-configuration": crossOrigin({
      GET: via(async (as, _req, origin) =>
        server(origin).oidc
          ? responseToVanilla(as.openidConfiguration())
          : json(404, { error: "openid connect needs https or localhost" }),
      ),
    }),
    "/.well-known/oauth-authorization-server": crossOrigin({
      GET: via(async (as, _req, issuer) => {
        return json(200, {
          issuer,
          authorization_endpoint: `${issuer}/oauth/authorize`,
          token_endpoint: `${issuer}/oauth/token`,
          revocation_endpoint: `${issuer}/oauth/revoke`,
          device_authorization_endpoint: `${issuer}/oauth/device_authorization`,
          registration_endpoint: `${issuer}/oauth/register`,
          jwks_uri: `${issuer}/oauth/jwks`,
          response_types_supported: ["code"],
          grant_types_supported: ["authorization_code", "refresh_token", "client_credentials", EXCHANGE, DEVICE_GRANT],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["none", "client_secret_basic", "client_secret_post"],
          scopes_supported: [...OIDC_SCOPES, ...SCOPES],
          client_id_metadata_document_supported: true,
          authorization_response_iss_parameter_supported: true,
        });
      }),
    }),
    // RFC 8628 for a TV. It asks here, shows `user_code`, and polls the token
    // endpoint; a person signed in on the web app enters the code below.
    // `verification_uri` is where the web app lives, not this TV's address.
    "/oauth/device_authorization": {
      POST: via(async (_as, req, origin, srv) => {
        const malformed = await formOnly(req);
        if (malformed) return malformed;
        const raw = await requestFromVanilla(req);
        noteClient(req, raw.body);
        if (raw.body.client_id !== CLIENTS.tv.id) throw OAuthException.invalidClient();
        const address = callerAddress(req, srv);
        const pending = take(pendingDeviceCodes(db));
        const codes = new Set(pending.map((c) => c.userCode));
        for (const code of deviceAskers.keys()) if (!codes.has(code)) deviceAskers.delete(code);
        const waiting = pending.filter((c) => deviceAskers.get(c.userCode) === address);
        if (waiting.length >= DEVICE_PENDING_PER_ADDRESS) {
          const first = Math.min(...waiting.map((c) => c.expiresAt.epochMilliseconds));
          return throttled(Math.max(1, Math.ceil((first - Date.now()) / 1000)), {
            error: "slow_down",
            error_description: `${DEVICE_PENDING_PER_ADDRESS} sign-ins are already waiting from this address`,
          });
        }
        const wait = deviceAsks.retryAfter(address);
        if (wait !== undefined)
          return throttled(wait, {
            error: "slow_down",
            error_description: "too many sign-ins were asked for from this address",
          });
        const asked: unknown = raw.body.scope;
        const scope = typeof asked === "string" && asked ? asked : [...CLIENTS.tv.scopes, ...OIDC_SCOPES].join(" ");
        if (pending.length >= DEVICE_PENDING_MAX)
          throw OAuthException.badRequest("too many devices are waiting to sign in; try again in a few minutes");
        const deviceCode = secret();
        const userCode = setupCode();
        const expiresAt = Temporal.Now.instant().toZonedDateTimeISO("UTC").add(DEVICE_TTL).toInstant();
        const device = deviceOf(raw.body);
        take(insertDeviceCode(db, { deviceCode, userCode, clientId: CLIENTS.tv.id, scope, expiresAt, device }));
        deviceAsks.fail(address);
        deviceAskers.set(userCode, address);
        onDevicePending?.(deviceAsk(userCode, device));
        const base = config.daemon.origins ? publicUrl(config) : origin;
        return json(200, {
          device_code: deviceCode,
          user_code: formatSetupCode(userCode),
          verification_uri: `${base}/activate`,
          verification_uri_complete: `${base}/activate?code=${formatSetupCode(userCode)}`,
          expires_in: DEVICE_TTL.total("seconds"),
          interval: DEVICE_INTERVAL_S,
        });
      }),
    },
    // The web app's side: a signed-in person looks a code up and decides.
    // Only the login session counts here, as at /authorize.
    "/oauth/device": {
      GET: (req: Request) => {
        if (!at(req)) return refused();
        if (!sessionUser(req)) return json(401, { error: "sign in" });
        const code = normalizeSetupCode(new URL(req.url, "http://localhost").searchParams.get("code") ?? "");
        const row = take(getDeviceCodeByUserCode(db, code));
        return row
          ? json(200, {
              client: "Skoop TV",
              code: formatSetupCode(code),
              ...(row.device ? { device: row.device } : {}),
            } satisfies DeviceView)
          : json(404, { error: "no TV is waiting on that code" });
      },
      POST: async (req: Request) => {
        const origin = at(req);
        if (!origin) return refused();
        if (!sameOrigin(req, origin)) return json(403, { error: "cross-origin approval refused" });
        const session = sessionOf(req);
        if (!session) return json(401, { error: "sign in" });
        const body = v.safeParse(DeviceDecision, await req.json().catch(() => undefined));
        if (!body.success) return json(400, { error: "code and approve expected" });
        const { code, approve, name } = body.output;
        const done = take(
          inSession(db, session, () => decideDeviceCode(db, normalizeSetupCode(code), session.userId, approve, name)),
        );
        if (done === undefined) return json(401, { error: "sign in" });
        return done ? new Response(null, { status: 204 }) : json(404, { error: "no TV is waiting on that code" });
      },
    },
    // What the login page needs before it renders: is there an owner yet, and
    // who is this browser already.
    "/oauth/status": {
      GET: (req: Request) => {
        const user = sessionUser(req);
        const origin = at(req);
        const claimable = unclaimed();
        // On the claim page it is a way to own the install, which only a group gives.
        const offered = sso && origin && signsInAt(sso, origin) && (!claimable || sso.owner_groups);
        return json(200, {
          claimable,
          user: user ? { name: user.name, role: user.role } : null,
          ...(offered ? { provider: sso.name } : {}),
        } satisfies OAuthStatus);
      },
    },
    "/oauth/login": {
      POST: async (req: Request, srv: Bun.Server<unknown>) => {
        const origin = at(req);
        if (!origin) return refused();
        if (!sameOrigin(req, origin)) return json(403, { error: "cross-origin login refused" });
        const body = v.safeParse(Login, await req.json().catch(() => undefined));
        if (!body.success) return json(400, { error: "name and password expected" });
        const name = body.output.name.toLowerCase().slice(0, NAME_KEY_MAX);
        const address = callerAddress(req, srv);
        const wait = Math.max(failedNames.retryAfter(name) ?? 0, failedAddresses.retryAfter(address) ?? 0);
        if (wait > 0) {
          // Debug: unlike refusals, throttled requests are not themselves limited.
          log.debug("login throttled", { name: body.output.name, address });
          return throttled(wait);
        }
        failedNames.fail(name);
        failedAddresses.fail(address);
        const user = take(getUserByName(db, body.output.name));
        const hash = user?.passwordHash || undefined;
        const matches = await verifyPassword(body.output.password, hash ?? (await hashForUnknownName()));
        const raw = user && hash && matches ? take(createPasswordSession(db, user, sessionTtl)) : undefined;
        if (!user || !raw) {
          log.warn("login refused", {
            name: body.output.name,
            known: user !== undefined,
            ...(user?.active === false ? { off_by: user.offBy.join(" and ") } : {}),
          });
          return json(401, { error: "wrong username or password" });
        }
        failedNames.clear(name);
        failedAddresses.forgive(address);
        log.info("login", { "user.name": user.name, origin });
        return json(200, { name: user.name, role: user.role }, Object.fromEntries(withSession(raw, origin)));
      },
    },
    // Sign-in at the OpenID provider. The start is a link, as the page's CSP
    // keeps a form from being redirected off this origin. Another site may link
    // here too (Core §4), but not change who is signed in.
    [`${OIDC_PATH}/start`]: {
      GET: atProvider(async ({ req, origin, provider: idp, back, headers, refuse }) => {
        const site = req.headers.get("sec-fetch-site");
        const elsewhere = site !== null && site !== "same-origin" && site !== "none";
        if (elsewhere && sessionOf(req)) return moved("/", headers);
        return idp.begin(`${origin}${OIDC_PATH}/callback`).match(
          ({ url, attempt: asked }) => {
            keepAttempt(req, origin, headers, { ...asked, back });
            return moved(url, headers);
          },
          (f) => refuse(f.code, f.message),
        );
      }),
    },
    // Only this browser's own attempt is taken up, once. It ends in the session
    // a password makes, and always in a redirect, which takes the code out of
    // the address.
    [`${OIDC_PATH}/callback`]: {
      GET: atProvider(async ({ req, origin, address, provider: idp, pending, back, headers, refuse }) => {
        const { search, searchParams } = urlOf(req);
        const fresh = pending?.state === searchParams.get("state") && Date.now() - pending.at < PENDING_TTL_S * 1000;
        if (!pending || !fresh || spentStates.retryAfter(pending.state) !== undefined)
          return refuse("expired", "no sign-in under way in this browser with that state");
        spentStates.fail(pending.state);
        // Only what reaches the provider counts: any page can send people here without an attempt.
        failedOidc.fail(address);
        const unsaid = `the provider sent no ${JSON.stringify(sso?.groups_claim)} claim for them: either they are in no group there, which some providers say this way, or it is not set up to send one (add it there for Skoop, add the scope it needs to auth.oidc.scopes, or name its claim in auth.oidc.groups_claim)`;
        const unsent =
          "the provider has not sent them over SCIM, and only auth.scim has groups; list groups in auth.oidc too for whoever it does not send";
        const roleLog = (fields: Fields, done: { user: User; was?: Role; kept?: true }, role: OidcIdentity["role"]) => {
          if (done.was) log.info("role changed", { ...fields, from: done.was, to: done.user.role });
          if (done.kept)
            log.warn("last owner kept", { ...fields, role: role === "missing" ? "no claim" : (role ?? "none") });
        };
        const link = (
          asked: NonNullable<Pending["link"]>,
          { issuer, subject, name, role, authAge }: OidcIdentity,
        ): Response => {
          const session = sessionOf(req);
          const who = { subject, ...(session ? { "user.name": session.user.name } : {}) };
          // Core §3.1.2.1: prompt=login must have them prove who they are, which some providers skip.
          if (authAge !== undefined && authAge > (Date.now() - pending.at) / 1000 + CLOCK_SLACK_S)
            return refuse("reauth", "the provider did not ask who they are again", who);
          const done =
            session?.userId === asked.user && session.idHash === asked.session
              ? take(
                  inSession(db, session, () => linkIdentity(db, asked.user, { issuer, subject, name, role, scimRole })),
                )
              : undefined;
          if (!done) return refuse("expired", "whoever asked is no longer signed in here", who);
          if (done.kind === "unsaid") return refuse("ungrouped", unsaid, who);
          if (done.kind === "unsent") return refuse("ungrouped", unsent, who);
          if (done.kind === "refused") return refuse("denied", "none of their groups is listed in auth.oidc", who);
          if (done.kind === "raise") return refuse("raise", "their groups there would raise their role", who);
          if (done.kind === "taken") return refuse("taken", "that account signs in as another user", who);
          if (done.kind !== "linked") return refuse("linked", "they have an account there already", who);
          const fields = { "user.name": done.user.name, issuer, subject };
          log.info("linked", fields);
          roleLog(fields, done, role);
          failedOidc.forgive(address);
          return moved(`${LINK_PATH}?link=ok`, headers);
        };
        const enter = (who: OidcIdentity) => {
          const { issuer, subject, sid, name, role } = who;
          if (endedSince(pending.at, who))
            return refuse("expired", "the provider ended that session before the sign-in was done", { subject });
          const claimable = unclaimed();
          const done = take(signInIdentity(db, { issuer, subject, name, role, scimRole }));
          if (done.kind === "unsaid") return refuse("ungrouped", unsaid, { subject });
          if (done.kind === "unsent") return refuse("ungrouped", unsent, { subject });
          if (done.kind === "refused")
            return refuse(
              "denied",
              `none of their groups is listed in ${scimRole ? "auth.scim or auth.oidc" : "auth.oidc"}${done.user ? "; turned off and signed out everywhere" : ""}`,
              { subject, ...(done.user ? { "user.name": done.user.name } : {}) },
            );
          if (done.kind === "off")
            return refuse("off", `turned off by ${done.user.offBy.join(" and ")}`, {
              subject,
              "user.name": done.user.name,
            });
          const { user } = done;
          const fields = { "user.name": user.name, issuer, subject };
          if (done.created) log.info("user made", { ...fields, role: user.role });
          if (done.on) log.info("turned on", { ...fields, by: "groups" });
          roleLog(fields, done, role);
          if (claimable && user.role === "owner") {
            setSetup(undefined);
            log.info("claimed", fields);
          }
          // The web app goes on with the tokens it has, which may be someone else's.
          for (const [cookie, path] of APP_COOKIES)
            headers.append("Set-Cookie", cookieHeader(cookie, path, "", origin, 0));
          login(user, origin, headers, { issuer, sid });
          failedOidc.forgive(address);
          log.info("login", { ...fields, origin });
          return moved(back, headers);
        };
        return idp
          .finish(new URL(`${origin}${OIDC_PATH}/callback${search}`), pending)
          .match(
            (who) => (pending.link === undefined ? enter(who) : link(pending.link, who)),
            (f) =>
              refuse(
                pending.link !== undefined && NOT_AGAIN.has(String(f.params?.answer)) ? "reauth" : f.code,
                f.message,
                f.params,
              ),
          )
          .catch(() => refuse("failed", "the sign-in could not be stored"));
      }),
    },
    // OpenID Connect Back-Channel Logout 1.0: the provider says that someone signed
    // out there. Its own address is not checked, as it may come in on an internal
    // one: the signed token is the proof. Every failure is a 400, ours too (§2.8),
    // and none is throttled: whoever shares the provider's address could otherwise
    // keep its sign-outs from getting here.
    [`${OIDC_PATH}/backchannel-logout`]: {
      POST: async (req: Request, srv: Bun.Server<unknown>): Promise<Response> => {
        if (!sso || !provider) return json(404, { error: "sign-in at a provider is not set up" });
        const address = callerAddress(req, srv);
        const noStore = { "Cache-Control": "no-store" };
        const no = (why: string) => {
          const level = warnedLogouts.retryAfter(address) === undefined ? "warn" : "debug";
          warnedLogouts.fail(address);
          log[level]("sign-out from the provider refused", { issuer: sso.issuer, why, address });
          return json(400, { error: "invalid_request", error_description: why }, noStore);
        };
        srv.timeout(req, OIDC_ANSWER_S);
        const text = await formText(req).catch(() => "");
        const [token, ...more] = new URLSearchParams(typeof text === "string" ? text : "").getAll("logout_token");
        if (!token || more.length > 0) return no("expected a form with one logout_token");
        return provider
          .logout(token)
          .andThen((who) => {
            // Resent, as its answer got lost: it is done.
            if (seenLogouts.retryAfter(who.jti) !== undefined) return ok(undefined);
            markEnded(who);
            return signOutAtProvider(db, sso.issuer, who).map((done) => {
              seenLogouts.fail(who.jti);
              log.info("signed out at the provider", {
                issuer: sso.issuer,
                ...(done?.user ? { "user.name": done.user } : {}),
                sessions: done?.sessions ?? 0,
                everywhere: who.sid === undefined,
              });
            });
          })
          .match(
            () => new Response(null, { status: 200, headers: noStore }),
            (f) => no(f.scope === "oidc" ? f.message : "the sign-out could not be stored"),
          )
          .catch(() => no("the token could not be checked"));
      },
    },
    // Someone's own account, linked to the one they have at the provider. The page
    // is told where to go, as only it can leave this origin.
    [`${OIDC_PATH}/link`]: {
      POST: onOwnAccount(async ({ req, origin, session, provider: idp, issuer, no }) => {
        if (take(hasIdentity(db, session.userId, issuer))) return no(409, "linked", "linked already");
        return idp.begin(`${origin}${OIDC_PATH}/callback`, { again: true }).match(
          ({ url, attempt: asked }) => {
            const headers = new Headers({ "content-type": "application/json", "Cache-Control": "no-store" });
            keepAttempt(req, origin, headers, {
              ...asked,
              back: "/",
              link: { user: session.userId, session: session.idHash },
            });
            return new Response(JSON.stringify({ url }), { headers });
          },
          (f) => no(502, f.code, f.message),
        );
      }),
    },
    [`${OIDC_PATH}/unlink`]: {
      POST: onOwnAccount(async ({ req, origin, session, issuer, no }) => {
        if (session.user.passwordHash === null)
          return no(409, "only_way_in", "without a password they could not sign in");
        // Unlinked, they could sign in there as someone new, whom the provider cannot turn off.
        if (config.auth.scim && take(isInScim(db, issuer, session.userId)))
          return no(409, "managed", "the provider looks after this account over SCIM");
        // Which of the web app's sign-ins is this browser's own.
        const access = cookieOf(req, ACCESS_COOKIE);
        const token = access
          ? await server(origin)
              .verifier.verify(access)
              .catch(() => undefined)
          : undefined;
        const family = typeof token?.jti === "string" ? take(familyOf(db, token.jti)) : undefined;
        const done = take(inSession(db, session, () => unlinkIdentity(db, session, issuer, { family })));
        if (done === undefined) return json(401, { error: "sign in" });
        if (done) log.info("unlinked", { "user.name": session.user.name, issuer });
        return new Response(null, { status: 204 });
      }),
    },
    "/oauth/logout": { POST: () => new Response(null, { status: 307, headers: { Location: LOGOUT_PATH } }) },
    // Ends this browser's sign-in: its login session and the web app's tokens
    // in it. The whole family, as a refresh still under way may have replaced
    // the token sent here.
    [LOGOUT_PATH]: {
      POST: (req: Request) => {
        const origin = at(req);
        if (!origin) return refused();
        if (!sameOrigin(req, origin)) return json(403, { error: "cross-origin logout refused" });
        const raw = cookieOf(req);
        if (raw) take(deleteSession(db, raw));
        const rt = cookieOf(req, REFRESH_COOKIE);
        const family = rt ? take(getTokenByRefresh(db, rt))?.codeId : undefined;
        if (family) take(revokeFamily(db, family));
        const headers = new Headers({ "content-type": "application/json" });
        for (const [name, path] of CLEAR_ALL) headers.append("Set-Cookie", cookieHeader(name, path, "", origin, 0));
        return new Response(JSON.stringify({ ok: true }), { headers });
      },
    },
    // The first owner. The code is printed by the daemon at start while the
    // database has no owner; it is single use and dies with the process.
    // /check lets the page verify the code before asking for an account.
    "/oauth/claim/check": {
      POST: async (req: Request, srv: Bun.Server<unknown>) => {
        const origin = at(req);
        if (!origin) return refused();
        if (!sameOrigin(req, origin)) return json(403, { error: "cross-origin claim refused" });
        const body = v.safeParse(v.pick(Claim, ["token"]), await req.json().catch(() => undefined));
        if (!body.success) return json(400, { error: "token expected" });
        return wrongCode(body.output.token, callerAddress(req, srv)) ?? new Response(null, { status: 204 });
      },
    },
    "/oauth/claim": {
      POST: async (req: Request, srv: Bun.Server<unknown>) => {
        const origin = at(req);
        if (!origin) return refused();
        if (!sameOrigin(req, origin)) return json(403, { error: "cross-origin claim refused" });
        const body = v.safeParse(Claim, await req.json().catch(() => undefined));
        if (!body.success) return json(400, { error: "token, name and a password of 8+ characters expected" });
        const wrong = wrongCode(body.output.token, callerAddress(req, srv));
        if (wrong) return wrong;
        const { name, password } = body.output;
        const user = take(claimOwner(db, { name, passwordHash: await hashPassword(password) }));
        if (user === "claimed") return json(409, { error: "already claimed" });
        if (user === "name-taken")
          return json(409, { error: `a user named ${name} already exists; choose another username` });
        setSetup(undefined);
        log.info("claimed", { "user.name": user.name });
        return json(201, { name: user.name, role: user.role }, Object.fromEntries(login(user, origin)));
      },
    },
  };

  // Resource-server side. The header is for clients that can set one, the
  // cookie is the web app's, and `/media` routes also accept RFC 6750 §2.3's
  // query parameter for players and cast receivers that can do neither.
  const credential = (req: Request, allowQuery: boolean): { raw: string; cookie: boolean } | undefined => {
    const h = req.headers.get("authorization");
    if (h?.startsWith("Bearer ")) return { raw: h.slice(7), cookie: false };
    const c = cookieOf(req, ACCESS_COOKIE);
    if (c) return { raw: c, cookie: true };
    const q = allowQuery ? new URL(req.url, "http://localhost").searchParams.get("access_token") : null;
    return q ? { raw: q, cookie: false } : undefined;
  };
  const challenge = (error: string, extra = "") => ({ "WWW-Authenticate": `Bearer error="${error}"${extra}` });
  // RFC 9728 §5.1: an MCP client learns from the 401 where to get a token for /mcp.
  const discovery = (resource: Resource, origin: string) =>
    resource === "mcp" ? `, resource_metadata="${metadataUrl(origin, "mcp")}", scope="${toolScopes.join(" ")}"` : "";
  const unauthorized = (msg: string, resource: Resource, origin: string) =>
    json(
      401,
      { error: msg },
      challenge("invalid_token", `, error_description="${msg.replaceAll('"', "'")}"${discovery(resource, origin)}`),
    );
  const verify = async (
    req: Request,
    allowQuery: boolean,
    resource: Resource,
  ): Promise<{ payload: AccessTokenPayload; origin: string } | Response> => {
    const origin = at(req);
    if (!origin) return refused();
    const cred = credential(req, allowQuery);
    if (!cred)
      return json(
        401,
        { error: "sign in" },
        challenge("invalid_token", `, error_description="no access token"${discovery(resource, origin)}`),
      );
    // The browser attaches the cookie for any page on this site; only the
    // app's own page may change things with it. Lax already withholds it
    // cross-site; this covers same-site origins and older browsers.
    if (cred.cookie && !SAFE_METHODS.has(req.method) && !sameOrigin(req, origin))
      return json(403, { error: "cross-origin request refused" });
    try {
      return { payload: await server(origin).verifier.verify(cred.raw), origin };
    } catch (e) {
      return unauthorized(
        e instanceof OAuthException ? (e.errorDescription ?? e.message) : "invalid token",
        resource,
        origin,
      );
    }
  };
  // Who is calling which of this server's resources, and with what scopes:
  // the token's, as far as the person's role still allows them. The CLI's
  // client-credentials token has no subject, so per-user routes must refuse
  // `userId: undefined`; `user` is for withUser.
  const authenticate = async (req: Request, resource: Resource, o: { query?: boolean } = {}) => {
    const verified = await verify(req, o.query === true, resource);
    if (verified instanceof Response) return verified;
    const { payload, origin } = verified;
    if (!audienceAccepts(payload.aud, payload.cid, origin, resource))
      return unauthorized(`token is not for ${origin}/${resource}`, resource, origin);
    const sub = Number(payload.sub);
    const userId = Number.isInteger(sub) && sub > 0 ? sub : undefined;
    // A cast's token has no row to look up: it ends with its person, not with a sign-in.
    const signIn = () =>
      (payload.via === "cast" ? ok(true) : isSignInLive(db, String(payload.jti))).andThen((signedIn) =>
        (signedIn && userId !== undefined ? getActiveUser(db, userId) : ok(undefined)).map((person) => ({
          signedIn,
          person,
        })),
      );
    const looked = signIn();
    // Not a 401: a client would drop a sign-in that may be fine.
    if (looked.isErr()) {
      log.failure(looked.error, "error");
      return json(503, { error: "cannot check the sign-in; try again" });
    }
    const { signedIn, person } = looked.value;
    if (!signedIn || (!person && payload.cid !== CLIENTS.cli.id)) return unauthorized("signed out", resource, origin);
    const user = {
      ...(person ? { "user.id": person.id, "user.name": person.name } : {}),
      ...(typeof payload.cid === "string" ? { "skoop.client": payload.cid } : {}),
      ...(payload.via === "cast" ? { "skoop.via": "cast" as const } : {}),
    };
    annotate(user);
    const client = typeof payload.cid === "string" ? payload.cid : undefined;
    // The CLI's token has no sign-in to end, and its row goes long before a stream of it does.
    const live = () =>
      userId === undefined ||
      signIn()
        .map((found) => found.signedIn && found.person !== undefined)
        .unwrapOr(true);
    const caller: Caller = { userId, origin, client, live };
    const allowed = person ? scopesOf(person.role) : SCOPES;
    const granted = typeof payload.scope === "string" ? payload.scope.split(" ") : [];
    const scopes: AuthScope[] = allowed.filter((s) => granted.includes(s));
    return { caller, scopes, user };
  };
  // An API route that needs `scope`. A handler that upgraded the request to
  // a WebSocket returns nothing.
  const guard =
    <Req extends Request, S extends Bun.Server<unknown>, Out extends Response | undefined = Response>(
      scope: AuthScope,
      handler: (req: Req, server: S, caller: Caller) => Out | Promise<Out>,
      o: { query?: boolean } = {},
    ) =>
    async (req: Req, srv: S): Promise<Out | Response> => {
      const a = await authenticate(req, "api", o);
      if (a instanceof Response) return a;
      if (!a.scopes.includes(scope))
        return json(403, { error: `needs scope ${scope}` }, challenge("insufficient_scope", `, scope="${scope}"`));
      return withUser(a.user, () => handler(req, srv, a.caller));
    };

  // A media-only token for another of the daemon's origins: what a TV gets
  // when the page that asked for it lives on a different address. Same shape
  // as the exchange grant's, so the verifier for that issuer takes it.
  const mediaToken = (issuer: string, caller: Pick<Caller, "userId">): Promise<string> => {
    const now = Math.floor(Date.now() / 1000);
    return atJwt.sign({
      iss: issuer,
      cid: CLIENTS.web.id,
      // The page asked, the TV fetches: telemetry tells a cast from the page playing itself.
      via: "cast",
      scope: "media:read",
      sub: caller.userId,
      exp: now + Math.floor(config.auth.media_hours.total("seconds")),
      nbf: now,
      iat: now,
      jti: secret(),
    });
  };

  // Asks still open, for a web app that opens after the TV asked.
  const pendingAsks = (): R<DeviceAsk[]> =>
    pendingDeviceCodes(db).map((cs) => cs.map((c) => deviceAsk(c.userCode, c.device)));
  return { routes, guard, authenticate, at, mediaToken, pendingAsks, setupToken: () => state.setup };
};
