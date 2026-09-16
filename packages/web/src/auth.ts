// The OAuth client side of the app: authorization code + PKCE against the
// daemon, a short access token in memory, a rotating refresh token in
// localStorage, and a long media-only token (RFC 8693 exchange) for URLs that
// media elements load without headers.

const CLIENT = "skoop-web";
const REFRESH_KEY = "skoop.refresh";
const PKCE_KEY = "skoop.pkce";
const SCOPE = [
  "openid",
  "profile",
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
].join(" ");
export const CALLBACK = "/callback";
export const LOGIN = "/login";

type Grant = { access_token: string; expires_in: number; refresh_token?: string; scope: string };
const isGrant = (x: unknown): x is Grant =>
  typeof x === "object" &&
  x !== null &&
  "access_token" in x &&
  typeof x.access_token === "string" &&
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
type Token = { value: string; scope: string; until: number };

const state: { access?: Token; media?: Token; refreshing?: Promise<Token | undefined> } = {};

const b64url = (bytes: Uint8Array) => bytes.toBase64({ alphabet: "base64url", omitPadding: true });
const fresh = (t: Token | undefined, slackMs = 30_000) => (t && Date.now() + slackMs < t.until ? t : undefined);
const asToken = (g: Grant): Token => ({
  value: g.access_token,
  scope: g.scope,
  until: Date.now() + g.expires_in * 1000,
});

const tokenRequest = async (fields: Record<string, string>): Promise<Grant | undefined> => {
  const res = await fetch("/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: CLIENT, ...fields }),
  }).catch(() => undefined);
  const body: unknown = res?.ok ? await res.json().catch(() => undefined) : undefined;
  return isGrant(body) ? body : undefined;
};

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

// The redirect_uri landing: exchanges the code, then restores the path the
// user was on. Returns false if this is not a callback or it failed.
const callback = async (): Promise<string | undefined> => {
  if (location.pathname !== CALLBACK) return undefined;
  const q = new URLSearchParams(location.search);
  const saved = sessionStorage.getItem(PKCE_KEY);
  sessionStorage.removeItem(PKCE_KEY);
  const code = q.get("code");
  if (!saved || !code) return undefined;
  const pkce: unknown = JSON.parse(saved);
  if (!isPkce(pkce) || q.get("state") !== pkce.nonce) return undefined;
  const { verifier, returnTo } = pkce;
  const grant = await tokenRequest({
    grant_type: "authorization_code",
    code,
    redirect_uri: location.origin + CALLBACK,
    code_verifier: verifier,
  });
  if (!grant) return undefined;
  store(grant);
  return returnTo.startsWith("/") && returnTo !== CALLBACK ? returnTo : "/";
};

const store = (g: Grant) => {
  state.access = asToken(g);
  if (g.refresh_token) localStorage.setItem(REFRESH_KEY, g.refresh_token);
};

// Every use rotates the refresh token; a failure means it was revoked or
// replayed, and the only way forward is the authorize page.
const refresh = (): Promise<Token | undefined> => {
  if (state.refreshing) return state.refreshing;
  const rt = localStorage.getItem(REFRESH_KEY);
  state.refreshing = (async () => {
    if (!rt) return undefined;
    const grant = await tokenRequest({ grant_type: "refresh_token", refresh_token: rt });
    if (!grant) {
      localStorage.removeItem(REFRESH_KEY);
      state.access = undefined;
      return undefined;
    }
    store(grant);
    return state.access;
  })().finally(() => {
    state.refreshing = undefined;
  });
  return state.refreshing;
};

// A valid access token, refreshing if needed; redirects to login when there
// is none to be had.
export const token = async (): Promise<string> => {
  const t = fresh(state.access) ?? (await refresh());
  return t ? t.value : login();
};

export const scopes = (): string[] => state.access?.scope.split(" ") ?? [];
export const can = (scope: string) => scopes().includes(scope);

// Long-lived, media:read only; rides in <video>, <img> and HLS segment URLs.
export const mediaToken = async (): Promise<string> => {
  const m = fresh(state.media, 60_000);
  if (m) return m.value;
  const grant = await tokenRequest({
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    subject_token: await token(),
    subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
    scope: "media:read",
  });
  if (!grant) return login();
  state.media = asToken(grant);
  return grant.access_token;
};
// The synchronous form URL builders use; `ready()` primes it before the app renders.
export const mediaTokenNow = () => fresh(state.media, 60_000)?.value ?? "";
export const withToken = (url: string) => `${url}${url.includes("?") ? "&" : "?"}access_token=${mediaTokenNow()}`;

// fetch with the bearer attached; one refresh-and-retry on 401.
export const authFetch = async (input: string, init: RequestInit = {}): Promise<Response> => {
  const go = (t: string) => fetch(input, { ...init, headers: { ...init.headers, authorization: `Bearer ${t}` } });
  const res = await go(await token());
  if (res.status !== 401) return res;
  const t = await refresh();
  return t ? go(t.value) : login();
};

// Run once before the app renders: finish a callback, or make sure a token
// exists, then prime the media token. Resolves to the path to show.
export const ready = async (): Promise<string> => {
  const back = await callback();
  await token();
  await mediaToken();
  return back ?? location.pathname + location.search;
};

export const logout = async () => {
  const rt = localStorage.getItem(REFRESH_KEY);
  localStorage.removeItem(REFRESH_KEY);
  state.access = undefined;
  state.media = undefined;
  await Promise.all([
    rt
      ? fetch("/oauth/revoke", {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ client_id: CLIENT, token: rt, token_type_hint: "refresh_token" }),
        }).catch(() => undefined)
      : undefined,
    fetch("/oauth/logout", { method: "POST" }).catch(() => undefined),
  ]);
  location.assign(LOGIN);
};
