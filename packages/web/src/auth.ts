import { attempt, attemptAsync, parseJson, errAsync, fail } from "@skoop/std/result";
import type { Grant } from "@skoop/contract";

// The OAuth client side of the app: authorization code + PKCE against the
// daemon. From this page the token endpoint answers with httpOnly cookies
// rather than tokens (api/oauth.ts), so the access token is never in reach
// of script and rides along with every fetch, <img>, <video> and
// EventSource on its own. The page only tracks when to refresh. The one
// token it does hold is the media-only one for URLs that leave the browser
// (AirPlay, Cast, an external player).

const CLIENT = "skoop-web";
const PKCE_KEY = "skoop.pkce";
const SESSION_KEY = "skoop.session";
const SCOPE = [
  "openid",
  "profile",
  "library:read",
  "media:read",
  "account",
  "watch",
  "downloads:write",
  "follows:write",
  "library:write",
  "users:read",
  "users:write",
  "settings:read",
  "settings:write",
].join(" ");
export const CALLBACK = "/callback";
export const LOGIN = "/login";

// What the token endpoint tells this page: lifetime and scope, the tokens
// themselves only for the exchange grant.
type Issued = Pick<Grant, "expires_in" | "scope"> & Partial<Pick<Grant, "access_token">>;
const isIssued = (x: unknown): x is Issued =>
  typeof x === "object" &&
  x !== null &&
  "expires_in" in x &&
  typeof x.expires_in === "number" &&
  "scope" in x &&
  typeof x.scope === "string";
type Pkce = { verifier: string; returnTo: string; nonce: string };
const isPkce = (x: unknown): x is Pkce =>
  typeof x === "object" &&
  x !== null &&
  "verifier" in x &&
  typeof x.verifier === "string" &&
  "returnTo" in x &&
  typeof x.returnTo === "string" &&
  "nonce" in x &&
  typeof x.nonce === "string";
type Token = { value: string; until: number };
// What the page knows about the access cookie it cannot read: when it lapses
// and what it grants. Kept across loads so a reload inside the token's
// lifetime renders without first asking the daemon.
type Remembered = { until: number; scope: string };
const isRemembered = (x: unknown): x is Remembered =>
  typeof x === "object" &&
  x !== null &&
  "until" in x &&
  typeof x.until === "number" &&
  "scope" in x &&
  typeof x.scope === "string";
const remembered = (): Remembered | undefined =>
  attempt("auth", () => localStorage.getItem(SESSION_KEY) ?? "null")
    .andThen((text) => parseJson(text))
    .map((raw) => (isRemembered(raw) ? raw : undefined))
    .unwrapOr(undefined);
const remember = (r: Remembered | undefined) =>
  r ? localStorage.setItem(SESSION_KEY, JSON.stringify(r)) : localStorage.removeItem(SESSION_KEY);

const state: {
  media?: Token;
  refreshing?: Promise<boolean>;
  timer?: ReturnType<typeof setTimeout>;
  // What the daemon granted this session; less than SCOPE for a viewer or manager.
  granted: string;
} = { granted: "" };

// Whether this session may call routes guarded by `scope`; owner-only parts
// of the UI hide behind it.
export const can = (scope: string) => state.granted.split(" ").includes(scope);

const b64url = (bytes: Uint8Array) => bytes.toBase64({ alphabet: "base64url", omitPadding: true });
const fresh = (t: Token | undefined, slackMs: number) => (t && Date.now() + slackMs < t.until ? t : undefined);

const tokenRequest = (fields: Record<string, string>): Promise<Issued | undefined> =>
  attemptAsync(
    "auth",
    fetch("/oauth/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: CLIENT, ...fields }),
    }),
  )
    .andThen((res) =>
      res.ok ? attemptAsync("auth", res.text()) : errAsync(fail("auth", `${res.status} ${res.statusText}`)),
    )
    .andThen((text) => parseJson(text))
    .map((body) => (isIssued(body) ? body : undefined))
    .unwrapOr(undefined);

// Sends the browser to the daemon's authorize endpoint; the login page takes
// over if there is no session there, and /callback lands the code.
export const login = async (returnTo = location.pathname + location.search): Promise<never> => {
  const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
  // No SubtleCrypto outside secure contexts (http://<lan-ip>): fall back to
  // the plain method, which the daemon accepts on such origins only.
  const s256 = crypto.subtle !== undefined;
  const challenge = s256
    ? b64url(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))))
    : verifier;
  const nonce = b64url(crypto.getRandomValues(new Uint8Array(16)));
  sessionStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, returnTo, nonce }));
  const q = new URLSearchParams({
    response_type: "code",
    client_id: CLIENT,
    redirect_uri: location.origin + CALLBACK,
    scope: SCOPE,
    state: nonce,
    nonce,
    code_challenge: challenge,
    code_challenge_method: s256 ? "S256" : "plain",
  });
  location.replace(`/oauth/authorize?${q}`);
  return new Promise<never>(() => {});
};

// The access cookie expires with the token, so a refresh is scheduled just
// ahead of that: a stream or a paused tab then never sees a 401. A refresh
// that fails leaves the next request to find out and go to login.
const schedule = (expiresIn: number) => {
  clearTimeout(state.timer);
  state.timer = setTimeout(() => void session(), Math.max(expiresIn - 60, 5) * 1000);
};
const granted = (issued: Issued) => {
  state.granted = issued.scope;
  schedule(issued.expires_in);
  remember({ until: Date.now() + issued.expires_in * 1000, scope: issued.scope });
};

// The redirect_uri landing: exchanges the code, then restores the path the
// user was on. Returns false if this is not a callback or it failed.
const callback = async (): Promise<string | undefined> => {
  if (location.pathname !== CALLBACK) return undefined;
  const q = new URLSearchParams(location.search);
  const saved = sessionStorage.getItem(PKCE_KEY);
  sessionStorage.removeItem(PKCE_KEY);
  const code = q.get("code");
  if (!saved || !code) return undefined;
  const pkce = parseJson(saved)
    .map((p) => (isPkce(p) ? p : undefined))
    .unwrapOr(undefined);
  if (!pkce || q.get("state") !== pkce.nonce) return undefined;
  const { verifier, returnTo } = pkce;
  const issued = await tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: location.origin + CALLBACK,
    code_verifier: verifier,
  });
  if (!issued) return undefined;
  granted(issued);
  return returnTo.startsWith("/") && returnTo !== CALLBACK ? returnTo : "/";
};

// The refresh token is a cookie the daemon reads itself. Every use rotates
// it; a failure means it was revoked, replayed or never there.
export const session = (): Promise<boolean> => {
  if (state.refreshing) return state.refreshing;
  state.refreshing = (async () => {
    const issued = await tokenRequest({ grant_type: "refresh_token" });
    if (issued) granted(issued);
    else remember(undefined);
    return issued !== undefined;
  })().finally(() => {
    state.refreshing = undefined;
  });
  return state.refreshing;
};

// Long-lived, media:read only, for URLs another device or program will
// fetch; the daemon takes the subject token from the cookie.
export const mediaToken = async (): Promise<string> => {
  const m = fresh(state.media, 60_000);
  if (m) return m.value;
  const issued = await tokenRequest({
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
    scope: "media:read",
  });
  if (!issued?.access_token) return login();
  state.media = { value: issued.access_token, until: Date.now() + issued.expires_in * 1000 };
  return issued.access_token;
};
// The synchronous form URL builders use; `ready()` primes it before the app renders.
export const mediaTokenNow = () => fresh(state.media, 60_000)?.value ?? "";
export const withToken = (url: string) => `${url}${url.includes("?") ? "&" : "?"}access_token=${mediaTokenNow()}`;

// fetch with the cookie attached by the browser; one refresh-and-retry on 401.
export const authFetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
  const res = await fetch(input, init);
  if (res.status !== 401) return res;
  return (await session()) ? fetch(input, init) : login();
};

// Run once before the app renders: finish a callback, or make sure the
// cookies are live. Resolves to the path to show. A session remembered with
// time to spare is taken as live, which keeps a round trip off the first
// paint; if the cookie is gone after all, the first 401 refreshes or logs in.
// The media token is only needed once the user plays something, so it primes
// off the critical path.
export const ready = async (): Promise<string> => {
  const back = await callback();
  const kept = back === undefined ? remembered() : undefined;
  if (kept && kept.until - Date.now() > 60_000) {
    state.granted = kept.scope;
    schedule((kept.until - Date.now()) / 1000);
  } else if (back === undefined && !(await session())) return login();
  void mediaToken();
  return back ?? location.pathname + location.search;
};

export const logout = async () => {
  clearTimeout(state.timer);
  state.media = undefined;
  remember(undefined);
  // Revokes the refresh token and clears every cookie, including the login session.
  await attemptAsync("auth", fetch("/oauth/logout", { method: "POST" }));
  location.assign(LOGIN);
};
