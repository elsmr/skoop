import { attemptAsync, parseJson } from "@skoop/std/result";
import type { AuthScope, ConsentRedirect, ConsentView } from "@skoop/contract";
import { Check, TriangleAlert } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { LOGIN } from "@/auth/session";
import { Logo } from "@/shared/Logo";
import { cap } from "@/shared/format";
import { Button } from "@/shared/ui/button";
import { m as msg } from "@/paraglide/messages";

// The authorization server's page for a third-party client, an MCP client
// say. The daemon sends the browser here from /oauth/authorize with the
// request's query string; the person's answer goes back with it, and the
// daemon says where the browser goes next. Both calls need only the login
// session: without one it is /login, then /oauth/authorize again.

const PERMISSIONS: Record<AuthScope, () => string> = {
  "library:read": msg.permission_library_read,
  "media:read": msg.permission_media_read,
  account: msg.permission_account,
  watch: msg.permission_watch,
  "downloads:write": msg.permission_downloads_write,
  "follows:write": msg.permission_follows_write,
  "library:write": msg.permission_library_write,
  "users:read": msg.permission_users_read,
  "users:write": msg.permission_users_write,
  "settings:read": msg.permission_settings_read,
  "settings:write": msg.permission_settings_write,
  torrents: msg.permission_torrents,
};
const isPermission = (s: unknown): s is AuthScope => typeof s === "string" && s in PERMISSIONS;

const isView = (x: unknown): x is ConsentView =>
  typeof x === "object" &&
  x !== null &&
  "name" in x &&
  typeof x.name === "string" &&
  "clientHost" in x &&
  typeof x.clientHost === "string" &&
  "redirectHost" in x &&
  typeof x.redirectHost === "string" &&
  "loopback" in x &&
  typeof x.loopback === "boolean" &&
  "scopes" in x &&
  Array.isArray(x.scopes) &&
  x.scopes.every(isPermission);
const isRedirect = (x: unknown): x is ConsentRedirect =>
  typeof x === "object" && x !== null && "redirect" in x && typeof x.redirect === "string";
// The daemon's errors, in either of its shapes: its own `error`, or an
// OAuth error's `error_description`.
const said = (x: unknown): string | undefined => {
  if (typeof x !== "object" || x === null) return undefined;
  if ("error_description" in x && typeof x.error_description === "string") return x.error_description;
  return "error" in x && typeof x.error === "string" ? x.error : undefined;
};

type Answer = { status: number; body: unknown };
const call = (search: string, init?: RequestInit): Promise<Answer | undefined> =>
  attemptAsync("consent", fetch(`/oauth/consent${search}`, init))
    .andThen((res) =>
      attemptAsync("consent", res.text()).map((text) => ({
        status: res.status,
        body: parseJson(text).unwrapOr(undefined),
      })),
    )
    .unwrapOr(undefined);

const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex items-baseline justify-between gap-4 px-3 py-2.5">
    <dt className="shrink-0 text-muted-foreground">{label}</dt>
    <dd className="min-w-0 text-right font-mono break-all">{value}</dd>
  </div>
);

export const Consent = () => {
  const [view, setView] = useState<ConsentView>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const request = location.search.slice(1);

  // The body of a 200; anything else is said on the page, or is a trip to /login.
  const answered = (a: Answer | undefined): unknown => {
    if (!a) return setError(msg.daemon_did_not_answer());
    if (a.status === 401)
      return location.replace(`${LOGIN}?${new URLSearchParams({ return: `/oauth/authorize?${request}` })}`);
    if (a.status !== 200) return setError(cap(said(a.body) ?? msg.unexpected_answer({ status: a.status })));
    return a.body;
  };
  const onView = useEffectEvent((a: Answer | undefined) => {
    const body = answered(a);
    if (isView(body)) setView(body);
    else if (body !== undefined) setError(msg.unexpected_answer({ status: 200 }));
  });
  useEffect(() => {
    const live = { current: true };
    void call(location.search).then((a) => live.current && onView(a));
    return () => {
      live.current = false;
    };
  }, []);

  const decide = async (approve: boolean) => {
    setBusy(true);
    const body = answered(
      await call("", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ request, approve }),
      }),
    );
    // Busy until the browser has left for the client.
    if (isRedirect(body)) return location.replace(body.redirect);
    setBusy(false);
    if (body !== undefined) setError(msg.unexpected_answer({ status: 200 }));
  };

  return (
    <main className="glow relative grid min-h-dvh place-items-center overflow-hidden p-6">
      <div className="w-full max-w-md space-y-6 rounded-3xl border bg-background/60 px-6 pt-8 pb-6 shadow-xl glass sm:px-8 sm:pt-10 sm:pb-8">
        <div className="flex flex-col items-center gap-4 text-center">
          <Logo aria-hidden className="size-14 drop-shadow-[0_12px_32px_oklch(0.5_0.2_22_/_50%)]" />
          {view && (
            <div className="space-y-2">
              <h1 className="text-xl font-semibold tracking-tight text-balance break-words">
                {msg.consent_title({ name: view.name })}
              </h1>
              <p className="text-sm text-balance text-muted-foreground">{msg.consent_lede()}</p>
            </div>
          )}
        </div>
        {view && (
          <>
            <dl className="divide-y rounded-lg border text-sm">
              <Row label={msg.consent_client_host()} value={view.clientHost} />
              <Row label={msg.consent_redirect_host()} value={view.redirectHost} />
            </dl>
            {view.loopback && (
              <p className="flex gap-2 text-sm text-warning">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                {msg.consent_loopback()}
              </p>
            )}
            <div className="space-y-2">
              <h2 className="text-sm font-medium">{msg.consent_scopes()}</h2>
              {view.scopes.length > 0 ? (
                <ul className="space-y-1.5 text-sm">
                  {view.scopes.map((s) => (
                    <li key={s} className="flex gap-2">
                      <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
                      {PERMISSIONS[s]()}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{msg.consent_no_scopes()}</p>
              )}
            </div>
            <div className="flex gap-2">
              <Button className="flex-1" loading={busy} onClick={() => void decide(true)}>
                {msg.approve()}
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => void decide(false)}>
                {msg.deny()}
              </Button>
            </div>
          </>
        )}
        {error && (
          <p role="alert" className="text-center text-sm text-balance text-destructive">
            {error}
          </p>
        )}
      </div>
    </main>
  );
};
