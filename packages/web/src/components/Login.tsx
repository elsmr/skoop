import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import logo from "../logo.svg";

// The authorization server's login page. It sets the daemon's session
// cookie, then sends the browser back to the /oauth/authorize URL it came
// from (or starts a fresh authorization). While the install has no owner,
// the same page claims it with the setup token the daemon printed.
type Status = { claimable: boolean; user: { name: string; role: string } | null; secure: boolean };
const isStatus = (x: unknown): x is Status =>
  typeof x === "object" && x !== null && "claimable" in x && typeof x.claimable === "boolean" && "user" in x;

const post = async (path: string, body: unknown) => {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data: { error?: string } = await res.json().catch(() => ({}));
  return res.ok ? undefined : (data.error ?? `${res.status} ${res.statusText}`);
};

export const Login = ({ onDone }: { onDone: () => void }) => {
  const [status, setStatus] = useState<Status>();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [token, setToken] = useState(new URLSearchParams(location.search).get("token") ?? "");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void fetch("/oauth/status")
      .then((r): Promise<unknown> => r.json())
      .then((x) => (isStatus(x) ? setStatus(x) : setError("unexpected reply from the daemon")))
      .catch(() => setError("daemon not reachable"));
  }, []);
  if (!status) return null;
  if (status.user && !status.claimable) {
    onDone();
    return null;
  }
  const claim = status.claimable;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const err = claim
      ? await post("/oauth/claim", { token, name, password })
      : await post("/oauth/login", { name, password });
    setBusy(false);
    if (err) return setError(err);
    onDone();
  };
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <form onSubmit={(e) => void submit(e)} className="w-full max-w-xs space-y-4">
        <div className="flex items-center gap-3">
          <img src={logo} alt="" className="size-10" />
          <div>
            <h1 className="text-lg font-semibold leading-tight">{claim ? "Claim this skoop" : "Sign in"}</h1>
            {claim && (
              <p className="text-xs text-muted-foreground">
                Nobody owns this install yet. The setup token is in the daemon's log.
              </p>
            )}
          </div>
        </div>
        {claim && (
          <Input
            aria-label="Setup token"
            placeholder="setup token"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            autoComplete="off"
            required
          />
        )}
        <Input
          aria-label="Name"
          placeholder="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="username"
          autoFocus={!claim}
          required
        />
        <Input
          aria-label="Password"
          type="password"
          placeholder={claim ? "choose a password (8+ characters)" : "password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={claim ? "new-password" : "current-password"}
          minLength={claim ? 8 : undefined}
          required
        />
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button type="submit" className="w-full" disabled={busy}>
          {claim ? "Create owner account" : "Sign in"}
        </Button>
      </form>
    </main>
  );
};
