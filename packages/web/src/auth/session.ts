import { attempt, attemptAsync, parseJson, errAsync, fail } from "@skoop/std/result";
import type { Grant } from "@skoop/contract";
import { shell } from "@/player/native";
import { hasOthers, servers } from "@/settings/Server";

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
const TURN_KEY = "skoop.turn";
const TURN_MS = 200;
// Nobody waits for a timer, and after a wake-up, when every tab's is overdue,
// what one tab writes can take longer to reach the others.
const TIMER_TURN_MS = 3_000;
// Longer than a refresh takes; a tab closed during one holds the others up for this long.
const BUSY_MS = 15_000;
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
// What the page knows about the access cookie it cannot read: when it was
// issued, when it lapses and what it grants. Kept across loads so a reload
// inside the token's lifetime renders without first asking the daemon, and
// across tabs, which share the cookies too.
type Remembered = { at: number; until: number; scope: string };
const isRemembered = (x: unknown): x is Remembered =>
  typeof x === "object" &&
  x !== null &&
  "at" in x &&
  typeof x.at === "number" &&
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
  // The last refresh asked for; the next waits for it.
  refreshing: Promise<unknown>;
  timer?: ReturnType<typeof setTimeout>;
  // What the daemon granted this session; less than SCOPE for a viewer or manager.
  granted: string;
} = { granted: "", refreshing: Promise.resolve() };

// Whether this session may call routes guarded by `scope`; owner-only parts
// of the UI hide behind it.
export const can = (scope: string) => state.granted.split(" ").includes(scope);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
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

// The access cookie expires with the token, so a refresh is scheduled ahead of
// that: a stream or a paused tab then never sees a 401. Each tab picks its own
// moment between 60 and 90 % of the lifetime, one in the background after those
// on screen, so that one refreshes and the rest find it done. A refresh that
// fails leaves the next request to find out and go to login.
const FIRST_DUE = 0.6;
const adopt = (r: Remembered) => {
  state.granted = r.scope;
  const part = (document.hidden ? 0.75 : FIRST_DUE) + Math.random() * 0.15;
  clearTimeout(state.timer);
  state.timer = setTimeout(() => void session(r.at, TIMER_TURN_MS), r.at + (r.until - r.at) * part - Date.now());
};
const granted = (issued: Issued) => {
  const now = Date.now();
  const r = { at: now, until: now + issued.expires_in * 1000, scope: issued.scope };
  remember(r);
  adopt(r);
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

// Whether some tab has refreshed after `since`, and lately enough to go on with.
// A time still to come means the clock was set back, and says nothing.
const takenOver = (since: number): boolean => {
  const r = remembered();
  const now = Date.now();
  if (!r || r.at <= since || r.at > now || now >= r.at + (r.until - r.at) * FIRST_DUE) return false;
  adopt(r);
  return true;
};
// The refresh token is a cookie the daemon reads itself. Every use rotates
// it; a failure means it was revoked, replayed or never there.
const refresh = async (): Promise<boolean> => {
  const issued = await tokenRequest({ grant_type: "refresh_token" });
  if (issued) granted(issued);
  else remember(undefined);
  return issued !== undefined;
};
// One tab at a time: two sending the same refresh token look like a thief to
// the daemon, which then ends the sign-in. On a plain-HTTP LAN address browsers
// have no locks; there a tab claims the turn in localStorage, with the time its
// claim ends, and goes if the claim still stands once other tabs have had time
// to see it. Of claims made at once the last one written stands. Nobody writes
// over one they can see, or tabs could keep taking the turn from each other.
const claimed = () => {
  const left = Number.parseInt(localStorage.getItem(TURN_KEY) ?? "0", 10) - Date.now();
  return left > 0 && left <= BUSY_MS;
};
const inTurn = async (since: number, turnMs: number): Promise<boolean> => {
  const renew = () => takenOver(since) || refresh();
  if (navigator.locks) return navigator.locks.request("skoop.refresh", renew);
  if (!claimed()) {
    const claim = `${Date.now() + turnMs + 1_000} ${Math.random()}`;
    localStorage.setItem(TURN_KEY, claim);
    await sleep(turnMs);
    if (localStorage.getItem(TURN_KEY) === claim) {
      localStorage.setItem(TURN_KEY, `${Date.now() + BUSY_MS} refreshing`);
      return Promise.resolve(renew()).finally(() => localStorage.removeItem(TURN_KEY));
    }
  }
  await sleep(1_000);
  return takenOver(since) || inTurn(since, turnMs);
};
// Renews the session, unless any tab did after `since`: when the refused
// request was sent, or the refresh that this one follows.
export const session = (since = Date.now(), turnMs = TURN_MS): Promise<boolean> => {
  const turn = state.refreshing.then(() => takenOver(since) || inTurn(since, turnMs));
  state.refreshing = turn.catch(() => false);
  return turn;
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
  const sent = Date.now();
  const res = await fetch(input, init);
  if (res.status !== 401) return res;
  return (await session(sent)) ? fetch(input, init) : login();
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
  if (kept && kept.until - Date.now() > 60_000) adopt(kept);
  else if (back === undefined && !(await session())) return login();
  void mediaToken();
  return back ?? location.pathname + location.search;
};

export const logout = async () => {
  clearTimeout(state.timer);
  state.media = undefined;
  remember(undefined);
  // The desktop app is signed out of this server only: with others, it shows its list. Asked
  // first, as once signed out any refused request sends this page to its login.
  const others = await servers().map(hasOthers).unwrapOr(false);
  // Revokes the refresh token and clears every cookie, including the login session.
  await attemptAsync("auth", fetch("/oauth/logout", { method: "POST" }));
  if (others && (await shell("switch_server")).isOk()) return;
  location.assign(LOGIN);
};
