const OWNER = { name: "owner", password: "correct horse" };

// Claims a fresh daemon as its owner and runs the PKCE flow; returns a bearer
// with every scope the owner role has. Shared by the api tests.
export const ownerToken = async (
  origin: string,
  setupToken: string,
  scope = "library:read media:read downloads:write follows:write library:write",
) => {
  const claim = await fetch(`${origin}/oauth/claim`, {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify({ token: setupToken, ...OWNER }),
  });
  if (claim.status !== 201) return Promise.reject(new Error(`claim failed: ${claim.status} ${await claim.text()}`));
  return tokenFor(origin, claim.headers.get("set-cookie")?.split(";")[0] ?? "", scope);
};

// Another bearer with only `scope`, for the owner `ownerToken` claimed or for `who`.
export const ownerTokenWith = async (origin: string, scope: string, who = OWNER) => {
  const login = await fetch(`${origin}/oauth/login`, {
    method: "POST",
    headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
    body: JSON.stringify(who),
  });
  if (login.status !== 200) return Promise.reject(new Error(`login failed: ${login.status} ${await login.text()}`));
  return tokenFor(origin, login.headers.get("set-cookie")?.split(";")[0] ?? "", scope);
};

const tokenFor = async (origin: string, cookie: string, scope: string) => {
  const verifier = "v".repeat(43);
  const challenge = new Bun.CryptoHasher("sha256").update(verifier).digest("base64url");
  const q = new URLSearchParams({
    response_type: "code",
    client_id: "skoop-web",
    redirect_uri: `${origin}/callback`,
    scope,
    state: "s",
    code_challenge: challenge,
    code_challenge_method: "S256",
  });
  const auth = await fetch(`${origin}/oauth/authorize?${q}`, { redirect: "manual", headers: { cookie } });
  const code = new URL(auth.headers.get("location") ?? "", origin).searchParams.get("code");
  if (!code) return Promise.reject(new Error(`authorize failed: ${auth.status} ${await auth.text()}`));
  const token = await fetch(`${origin}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: "skoop-web",
      code,
      redirect_uri: `${origin}/callback`,
      code_verifier: verifier,
    }),
  });
  const body: { access_token: string } = await token.json();
  return body.access_token;
};
