import {
  allowInsecureRequests,
  authorizationCodeGrant,
  AuthorizationResponseError,
  buildAuthorizationUrl,
  calculatePKCECodeChallenge,
  type ClientAuth,
  ClientError,
  ClientSecretBasic,
  ClientSecretPost,
  type Configuration,
  customFetch,
  type CustomFetch,
  discovery,
  enableNonRepudiationChecks,
  fetchUserInfo,
  type IDToken,
  randomNonce,
  randomPKCECodeVerifier,
  randomState,
  ResponseBodyError,
} from "openid-client";
import { createRemoteJWKSet, customFetch as keyFetch, errors as jose, jwtVerify, type JWTPayload } from "jose";
import * as v from "valibot";
import { invalid, type Role, type SignInError } from "@skoop/contract";
import { err, type Failure, fail, ok, okAsync, type RA, type Result, ResultAsync } from "@skoop/std/result";
import { isSecureUrl, request } from "./http";

// Sign-in at an OpenID Connect provider (Core 1.0, code flow). openid-client
// speaks the protocol; what it lets pass and the specs do not is checked here.

const SCOPE = "oidc";
// Discovery is trusted this long; the keys have a shorter life inside the library.
const KEPT_MS = 60 * 60_000;

// Which groups give which role, in auth.oidc or in auth.scim.
export type GroupNames = { owner_groups?: string[]; manager_groups?: string[]; viewer_groups?: string[] };
export type OidcOptions = GroupNames & {
  issuer: string;
  client_id: string;
  client_secret: string;
  scopes: string[];
  allow_http: boolean;
  groups_claim: string;
};
// Whether the provider's groups decide who gets in, and as what.
export const rolesFromGroups = (o: GroupNames): boolean =>
  (o.owner_groups ?? o.manager_groups ?? o.viewer_groups) !== undefined;
const roleIn = (o: GroupNames, groups: string[]): Role | null => {
  const within = (named: string[] = []) => named.some((g) => groups.includes(g));
  if (within(o.owner_groups)) return "owner";
  if (within(o.manager_groups)) return "manager";
  return within(o.viewer_groups) ? "viewer" : null;
};
// What membership over SCIM gives, where it decides roles.
export const scimRoleOf = (config: {
  auth: { scim?: GroupNames };
}): ((groups: string[]) => Role | null) | undefined => {
  const { scim } = config.auth;
  return scim && rolesFromGroups(scim) ? (groups) => roleIn(scim, groups) : undefined;
};
// What ties an answer to the browser that asked.
export type OidcAttempt = { state: string; nonce: string; verifier: string };
// `role` is what the groups say: null when they let the person in nowhere, "missing" when the
// provider sent no claim about them; absent when no groups are set.
export type OidcIdentity = {
  issuer: string;
  subject: string;
  sid: string | null;
  name: string | undefined;
  role?: Role | null | "missing";
  // Seconds between proving who they are and this answer, by the provider's clock, if it says.
  authAge?: number;
};
// Who the provider says is signed out: one session, or with `subject` alone everything of a person.
export type OidcLogout = { jti: string; sid?: string; subject?: string };
type OidcFailure = Failure & { code: SignInError };
type Checked<T> = ResultAsync<T, OidcFailure>;

const refusal = (code: SignInError, message: string): OidcFailure => ({ ...fail(SCOPE, message), code });

// The provider did not answer, or answered that it cannot now.
class Unreachable extends Error {}

const LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";
// Back-Channel Logout §4.1: many providers type it as any JWT, or not at all.
const LOGOUT_TYPES = new Set(["", "jwt", "logout+jwt"]);
// How old one may be, whatever its own `exp`: a replay is remembered for no longer.
export const LOGOUT_AGE_S = 10 * 60;
const CLOCK_TOLERANCE_S = 30;
const Id = v.pipe(v.string(), v.minLength(1), v.maxLength(255));
const NamesItself = v.object({ cause: v.object({ body: v.object({ issuer: v.string() }) }) });
const WORD = /^[a-z_]{1,40}$/;
// What a token endpoint says to a wrong secret: RFC 6749 §5.2, and Keycloak.
const WRONG_CLIENT = new Set(["invalid_client", "unauthorized_client"]);
const WRONG_CLIENT_HINT = ": check auth.oidc.client_id and client_secret";

// For the log: the library's words and an error code of the provider's, never
// the provider's prose or the failure itself, whose cause holds codes and tokens.
const refused = (e: unknown): OidcFailure => {
  const cause = e instanceof ClientError ? e.cause : undefined;
  if (cause instanceof Unreachable) return refusal("unavailable", cause.message);
  if (e instanceof AuthorizationResponseError || e instanceof ResponseBodyError) {
    const code =
      e.error === "access_denied"
        ? "denied"
        : e.error === "temporarily_unavailable" || e.error === "server_error"
          ? "unavailable"
          : "failed";
    const answer = WORD.test(e.error) ? e.error : "an error";
    const hint = e instanceof ResponseBodyError && WRONG_CLIENT.has(answer) ? WRONG_CLIENT_HINT : "";
    return { ...refusal(code, `the provider answered ${answer}${hint}`), params: { answer } };
  }
  if (!(e instanceof Error)) return refusal("failed", "the provider's answer was refused");
  return refusal("failed", cause instanceof Error ? `${e.message}: ${cause.message}` : e.message);
};
// Only what to call someone new, never who they are (Core §5.7).
const nameIn = (claims: Record<string, unknown>): string | undefined =>
  [claims.preferred_username, claims.name].filter((x) => typeof x === "string").find((x) => x !== "");
const attempted = <T>(run: () => Promise<T>): Checked<T> => ResultAsync.fromPromise(run(), refused);

export const oidcProvider = (o: OidcOptions) => {
  // The library reads the errors in a 4xx itself; a 5xx has nothing to read.
  // One try each: a code may be sent once (RFC 6749 §4.1.2), and someone is waiting.
  const fetcher: CustomFetch = async (url, { body, method, headers: { "user-agent": _, ...headers } }) => {
    const unreachable = (why: string) => Promise.reject<Response>(new Unreachable(why));
    const { host } = new URL(url);
    if (!o.allow_http && !isSecureUrl(url)) return unreachable(`the provider names an address on plain http, ${host}`);
    // The token request's form is the only body the library sends here.
    const form = body instanceof URLSearchParams ? body : undefined;
    const answer = await request(SCOPE, url, {
      method,
      headers,
      body: form,
      redirect: "manual",
      retries: 1,
      anyStatus: true,
      // A pooled connection may be closed by the other end just as it is used
      // again, and a code that got lost that way cannot be sent once more.
      keepalive: false,
    });
    if (answer.isErr()) return unreachable(answer.error.message);
    const { status, body: said, headers: named } = answer.value;
    if (status >= 500) return unreachable(`HTTP ${status} from ${host}`);
    // The token endpoint names its error in the body; beside a challenge, which a
    // wrong secret must have (RFC 6749 §5.2), the library does not read it.
    if (method !== "POST" || !named.has("www-authenticate")) return answer.value;
    const plain = new Headers(named);
    plain.delete("www-authenticate");
    return new Response(said, { status, headers: plain });
  };
  const [basic, post] = [ClientSecretBasic(o.client_secret), ClientSecretPost(o.client_secret)];
  // RFC 6749 §2.3.1: the secret goes in the body only for a provider that takes it nowhere else.
  const authentication: ClientAuth = (as, ...rest) => {
    const offered = as.token_endpoint_auth_methods_supported ?? ["client_secret_basic"];
    const onlyPost = offered.includes("client_secret_post") && !offered.includes("client_secret_basic");
    return (onlyPost ? post : basic)(as, ...rest);
  };
  // Without the first of these the library does not look at an ID token's signature.
  // The second lets loopback through as well; `fetcher` refuses any other plain http.
  const options = [
    enableNonRepudiationChecks,
    ...(o.allow_http || new URL(o.issuer).protocol === "http:" ? [allowInsecureRequests] : []),
  ];

  const discover = (): Checked<Configuration> =>
    ResultAsync.fromPromise(
      discovery(new URL(o.issuer), o.client_id, undefined, authentication, {
        [customFetch]: fetcher,
        execute: options,
      }),
      (e): OidcFailure =>
        v.is(NamesItself, e) ? misnamed(e.cause.body.issuer) : refusal("unavailable", refused(e).message),
    ).andThen((c) => {
      const { issuer, authorization_endpoint: page } = c.serverMetadata();
      // Discovery §4.3: identical, where the library compares normalised URLs.
      if (issuer !== o.issuer) return err(misnamed(issuer));
      return page !== undefined && URL.canParse(page) && (o.allow_http || isSecureUrl(page))
        ? ok(c)
        : err(refusal("unavailable", "the provider has no authorization endpoint on https"));
    });
  const misnamed = (name: string): OidcFailure => ({
    ...refusal(
      "unavailable",
      `the provider calls itself ${name}, auth.oidc.issuer says ${o.issuer}; they must be the same`,
    ),
    params: { itself: name },
  });
  // Before its address is saved: one that is wrong would only show when someone signs in.
  const test = (): RA<void> =>
    discover()
      .map(() => undefined)
      .mapErr((f) => {
        const itself = f.params?.itself;
        const key = "auth.oidc.issuer";
        return itself === undefined
          ? invalid(f.message, "provider_unreachable", { key, why: f.message })
          : invalid(f.message, "provider_misnamed", { key, itself });
      });

  // Read when first needed, so a provider that is down does not stop the daemon.
  type Reading = { config: Promise<Result<Configuration, OidcFailure>>; until: number };
  const known: { reading?: Reading } = {};
  const configuration = (): Checked<Configuration> => {
    const kept = known.reading && Date.now() < known.reading.until ? known.reading : undefined;
    const reading = kept ?? { config: Promise.resolve(discover()), until: Date.now() + KEPT_MS };
    known.reading = reading;
    return new ResultAsync(reading.config).orTee(() => {
      if (known.reading === reading) known.reading = undefined;
    });
  };

  const scope = ["openid", ...o.scopes.filter((s) => s !== "openid" && s !== "offline_access")].join(" ");

  // Where to send the browser, and what to keep in it until it is back. `again`:
  // the provider is to ask who they are even if it knows.
  const begin = (redirectUri: string, { again = false } = {}): Checked<{ url: string; attempt: OidcAttempt }> =>
    configuration().andThen((c) =>
      attempted(async () => {
        const attempt = { state: randomState(), nonce: randomNonce(), verifier: randomPKCECodeVerifier() };
        const url = buildAuthorizationUrl(c, {
          redirect_uri: redirectUri,
          scope,
          state: attempt.state,
          nonce: attempt.nonce,
          code_challenge: await calculatePKCECodeChallenge(attempt.verifier),
          code_challenge_method: "S256",
          ...(again ? { prompt: "login" } : {}),
        });
        return { url: url.href, attempt };
      }),
    );

  const checked = (claims: IDToken | undefined): Result<IDToken, OidcFailure> => {
    if (!claims) return err(refusal("failed", "the provider sent no ID token"));
    // Core §3.1.3.7(3): the library lets other audiences through when `azp` is this client.
    if (![claims.aud].flat().every((a) => a === o.client_id))
      return err(refusal("failed", "the ID token is for other clients as well"));
    // Core §2.
    if (!/^[\x00-\x7f]{1,255}$/.test(claims.sub))
      return err(refusal("failed", "the ID token's sub is not 1 to 255 ASCII characters"));
    // It is copied to every token of the session; one cut short could not end it.
    if (typeof claims.sid === "string" && claims.sid.length > 255)
      return err(refusal("failed", "the ID token's sid is over 255 characters"));
    return ok(claims);
  };

  const groupsIn = (claims: Record<string, unknown>): Result<string[] | undefined, OidcFailure> => {
    if (!Object.hasOwn(claims, o.groups_claim)) return ok(undefined);
    const given = claims[o.groups_claim];
    const groups = typeof given === "string" ? [given] : given;
    return v.is(v.array(v.string()), groups)
      ? ok(groups)
      : err(refusal("failed", `the provider's ${JSON.stringify(o.groups_claim)} claim is not a list of names`));
  };

  // Who came back. `callback` is the address the provider sent the browser to, query included.
  const finish = (callback: URL, { state, nonce, verifier }: OidcAttempt): Checked<OidcIdentity> =>
    configuration().andThen((c) =>
      attempted(() =>
        authorizationCodeGrant(c, callback, {
          expectedState: state,
          expectedNonce: nonce,
          pkceCodeVerifier: verifier,
          idTokenExpected: true,
        }),
      ).andThen((tokens) =>
        checked(tokens.claims()).asyncAndThen((claims) => {
          const sid = typeof claims.sid === "string" ? claims.sid : null;
          const grouped = rolesFromGroups(o);
          // Core §5.4: a provider may give claims about the person there only.
          const complete = nameIn(claims) !== undefined && (!grouped || Object.hasOwn(claims, o.groups_claim));
          const asked: Checked<Record<string, unknown>> =
            complete || !c.serverMetadata().userinfo_endpoint
              ? okAsync({})
              : attempted(() => fetchUserInfo(c, tokens.access_token, claims.sub));
          return asked.andThen((info) =>
            (grouped
              ? groupsIn(Object.hasOwn(claims, o.groups_claim) ? claims : info).mapErr((f): OidcFailure => ({
                  ...f,
                  params: { subject: claims.sub },
                }))
              : ok(undefined)
            ).map((groups): OidcIdentity => ({
              issuer: o.issuer,
              subject: claims.sub,
              sid,
              name: nameIn(claims) ?? nameIn(info),
              ...(claims.auth_time === undefined ? {} : { authAge: claims.iat - claims.auth_time }),
              ...(grouped ? { role: groups ? roleIn(o, groups) : "missing" } : {}),
            })),
          );
        }),
      ),
    );

  // One key set for the process, apart from the library's own: it fetches again
  // for an unknown key, but not within half a minute, however many ask.
  const kept: { keys?: { uri: string; set: ReturnType<typeof createRemoteJWKSet> } } = {};
  const keysAt = (uri: string) => {
    if (kept.keys?.uri !== uri)
      kept.keys = {
        uri,
        set: createRemoteJWKSet(new URL(uri), {
          [keyFetch]: (url, { method, headers }) =>
            fetcher(url, { method, headers: Object.fromEntries(headers), body: undefined, redirect: "manual" }),
          timeoutDuration: 10_000,
        }),
      };
    return kept.keys.set;
  };
  const isTable = (x: unknown): x is Record<string, unknown> =>
    v.is(v.record(v.string(), v.unknown()), x) && !Array.isArray(x);
  // Back-Channel Logout §2.6, what the library does not look at.
  const loggedOut = (typ: string | undefined, claims: JWTPayload): Result<OidcLogout, OidcFailure> => {
    const no = (why: string) => err(refusal("failed", why));
    if (!LOGOUT_TYPES.has((typ ?? "").toLowerCase().replace(/^application\//, "")))
      return no("wrong typ for a logout token");
    if (![claims.aud].flat().every((a) => a === o.client_id)) return no("the token is for other clients as well");
    // An ID token has one; a logout token must not, so that neither passes for the other.
    if (Object.hasOwn(claims, "nonce")) return no("a logout token must not have a nonce");
    const { events, sid, sub, jti } = claims;
    if (!isTable(events) || !isTable(events[LOGOUT_EVENT])) return no("events does not say this is a logout");
    if (!v.is(Id, jti)) return no("jti is not a string of 1 to 255 characters");
    if (sid === undefined && sub === undefined) return no("neither sub nor sid");
    if (sid !== undefined && !v.is(Id, sid)) return no("sid is not a string of 1 to 255 characters");
    if (sub !== undefined && !v.is(Id, sub)) return no("sub is not a string of 1 to 255 characters");
    return ok({ jti, ...(sid === undefined ? {} : { sid }), ...(sub === undefined ? {} : { subject: sub }) });
  };
  // Checks a logout token as an ID token's signature and claims are checked.
  const logout = (token: string): Checked<OidcLogout> =>
    configuration().andThen((c) => {
      const { jwks_uri: uri, id_token_signing_alg_values_supported: listed = ["RS256"] } = c.serverMetadata();
      const algorithms = listed.filter((a) => a !== "none" && !a.startsWith("HS"));
      if (uri === undefined || !URL.canParse(uri)) return err(refusal("unavailable", "the provider names no keys"));
      return ResultAsync.fromPromise(
        jwtVerify(token, keysAt(uri), {
          issuer: o.issuer,
          audience: o.client_id,
          algorithms,
          requiredClaims: ["iss", "aud", "iat", "exp", "jti", "events"],
          maxTokenAge: LOGOUT_AGE_S,
          clockTolerance: CLOCK_TOLERANCE_S,
        }),
        (e) =>
          e instanceof Unreachable
            ? refusal("unavailable", e.message)
            : refusal("failed", e instanceof jose.JOSEError ? e.message : "the token could not be checked"),
      ).andThen(({ payload, protectedHeader }) => loggedOut(protectedHeader.typ, payload));
    });

  return { begin, finish, logout, test };
};
