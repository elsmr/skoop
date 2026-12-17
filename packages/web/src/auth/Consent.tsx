import { attemptAsync, parseJson } from "@skoop/std/result";
import type { AuthScope, ConsentDecision, ConsentRedirect, ConsentView, Resource, SCOPE_GROUPS } from "@skoop/contract";
import { ChevronDown, TriangleAlert } from "lucide-react";
import { useEffect, useEffectEvent, useId, useState } from "react";
import { LOGIN } from "@/auth/session";
import { Logo } from "@/shared/Logo";
import { cap, list } from "@/shared/format";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/utils";
import { m as msg } from "@/paraglide/messages";

// The authorization server's page for a third-party client, an MCP client
// say. The daemon sends the browser here from /oauth/authorize with the
// request's query string; the person's answer goes back with it, and the
// daemon says where the browser goes next. Both calls need only the login
// session: without one it is /login, then /oauth/authorize again.

// Also what Settings › Devices says a connected app may do and reaches.
export const PERMISSIONS: Record<AuthScope, () => string> = {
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
export const RESOURCES: Record<Resource, () => string> = {
  mcp: msg.consent_resource_mcp,
  api: msg.consent_resource_api,
};
const isResource = (r: unknown): r is Resource => typeof r === "string" && r in RESOURCES;
type GroupName = (typeof SCOPE_GROUPS)[number]["name"];
const GROUPS: Record<GroupName, () => string> = {
  library: msg.library,
  downloads: msg.downloads,
  follows: msg.consent_group_follows,
  watching: msg.consent_group_watching,
  account: msg.consent_group_account,
  administration: msg.consent_group_administration,
};
const isPermission = (s: unknown): s is AuthScope => typeof s === "string" && s in PERMISSIONS;
const isGroup = (g: unknown): g is ConsentView["groups"][number] =>
  typeof g === "object" &&
  g !== null &&
  "name" in g &&
  typeof g.name === "string" &&
  g.name in GROUPS &&
  "scopes" in g &&
  Array.isArray(g.scopes) &&
  g.scopes.every(isPermission);

const isView = (x: unknown): x is ConsentView =>
  typeof x === "object" &&
  x !== null &&
  "name" in x &&
  typeof x.name === "string" &&
  "verified" in x &&
  typeof x.verified === "boolean" &&
  "clientHost" in x &&
  typeof x.clientHost === "string" &&
  "redirectHost" in x &&
  typeof x.redirectHost === "string" &&
  "loopback" in x &&
  typeof x.loopback === "boolean" &&
  "scopes" in x &&
  Array.isArray(x.scopes) &&
  x.scopes.every(isPermission) &&
  "groups" in x &&
  Array.isArray(x.groups) &&
  x.groups.every(isGroup) &&
  "resources" in x &&
  Array.isArray(x.resources) &&
  x.resources.every(isResource);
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

// One group of scopes: a checkbox for all of them (mixed when some are
// ticked), a count, and a disclosure with a checkbox per scope.
const Group = ({
  name,
  scopes,
  chosen,
  onChoose,
}: {
  name: GroupName;
  scopes: AuthScope[];
  chosen: ReadonlySet<AuthScope>;
  onChoose: (scopes: AuthScope[], on: boolean) => void;
}) => {
  const [open, setOpen] = useState(true);
  const items = useId();
  const ticked = scopes.filter((s) => chosen.has(s)).length;
  return (
    <li className="rounded-lg border">
      <div className="flex items-center gap-2 py-1 pr-1 pl-3">
        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 py-1.5 font-medium">
          <input
            type="checkbox"
            className="size-4 shrink-0 cursor-pointer accent-primary"
            checked={ticked === scopes.length}
            ref={(el) => {
              if (el) el.indeterminate = ticked > 0 && ticked < scopes.length;
            }}
            onChange={(e) => onChoose(scopes, e.target.checked)}
          />
          {GROUPS[name]()}
        </label>
        <span className="text-xs text-muted-foreground tabular-nums">
          {msg.consent_group_count({ ticked, total: scopes.length })}
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-expanded={open}
          aria-controls={items}
          aria-label={msg.consent_group_details({ group: GROUPS[name]() })}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown aria-hidden className={cn("transition-transform", open && "rotate-180")} />
        </Button>
      </div>
      <ul id={items} hidden={!open} className="space-y-1 border-t px-3 py-2">
        {scopes.map((s) => (
          <li key={s}>
            <label className="flex cursor-pointer items-start gap-2.5 py-1">
              <input
                type="checkbox"
                className="mt-0.5 size-4 shrink-0 cursor-pointer accent-primary"
                checked={chosen.has(s)}
                onChange={(e) => onChoose([s], e.target.checked)}
              />
              {PERMISSIONS[s]()}
            </label>
          </li>
        ))}
      </ul>
    </li>
  );
};

export const Consent = () => {
  const [view, setView] = useState<ConsentView>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Everything the page shows starts ticked.
  const [chosen, setChosen] = useState<ReadonlySet<AuthScope>>(new Set());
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
    if (!isView(body)) {
      if (body !== undefined) setError(msg.unexpected_answer({ status: 200 }));
      return;
    }
    setView(body);
    setChosen(new Set(body.scopes));
  });
  useEffect(() => {
    const live = { current: true };
    void call(location.search).then((a) => live.current && onView(a));
    return () => {
      live.current = false;
    };
  }, []);

  const choose = (scopes: AuthScope[], on: boolean) => {
    const next = new Set(chosen);
    for (const s of scopes) {
      if (on) next.add(s);
      else next.delete(s);
    }
    setChosen(next);
  };
  const decide = async (approve: boolean) => {
    setBusy(true);
    const decision: ConsentDecision = approve ? { request, approve, scopes: [...chosen] } : { request, approve };
    const body = answered(
      await call("", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(decision),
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
              {view.verified ? (
                <Row label={msg.consent_client_host()} value={view.clientHost} />
              ) : (
                <p className="px-3 py-2.5 text-muted-foreground">{msg.consent_unverified()}</p>
              )}
              <Row label={msg.consent_redirect_host()} value={view.redirectHost} />
              <Row label={msg.consent_resources()} value={list(view.resources.map((r) => RESOURCES[r]()))} />
            </dl>
            {view.loopback && (
              <p className="flex gap-2 text-sm text-warning">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                {msg.consent_loopback()}
              </p>
            )}
            <div className="space-y-2">
              <h2 className="text-sm font-medium">{msg.consent_scopes()}</h2>
              {view.groups.length > 0 ? (
                <ul className="space-y-2 text-sm">
                  {view.groups.map((g) => (
                    <Group key={g.name} name={g.name} scopes={g.scopes} chosen={chosen} onChoose={choose} />
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">{msg.consent_no_scopes()}</p>
              )}
            </div>
            <div className="flex gap-2">
              <Button
                className="flex-1"
                loading={busy}
                disabled={view.scopes.length > 0 && chosen.size === 0}
                onClick={() => void decide(true)}
              >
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
