import { Blocks, Tv } from "lucide-react";
import { toast, Button, ConfirmDialog, List, ListRow, Skeleton } from "@skoop/ui";
import { Link } from "wouter";
import { useFetched, useTasks } from "@/shared/hooks";
import { ago, list } from "@/shared/format";
import { m as msg } from "@/paraglide/messages";
import { getLocale } from "@/paraglide/runtime";
import { ACTIVATE } from "@/routes";
import { me } from "@/api/users";
import type { AppGrantView } from "@skoop/contract";
import { PERMISSIONS, RESOURCES } from "@/auth/Consent";

// A CIMD client's id is a URL the app chose; its host is what consent showed
// and what the person can recognise, the app's own name being only its claim.
// A registered app's id is opaque, so its claimed name is all there is to show.
const labelOf = (a: AppGrantView) =>
  a.verified || a.name === undefined ? (URL.canParse(a.client) ? new URL(a.client).host : a.client) : a.name;

// Apps outside Skoop (MCP clients) this user approved, each revoked as a whole.
const ConnectedApps = () => {
  const [rows, , reload] = useFetched(() => me.apps());
  const [busy, run] = useTasks<string>();
  const revoke = (a: AppGrantView) => {
    const client = a.client;
    return run(
      client,
      () => me.revokeApp(client),
      () => {
        toast.success(msg.app_revoked());
        reload();
      },
    );
  };
  return (
    <>
      <h3 className="border-t pt-6 text-body font-medium">{msg.connected_apps()}</h3>
      <p className="text-body text-muted-foreground">{msg.connected_apps_intro({ minutes: 15 })}</p>
      {rows === undefined ? (
        <Skeleton className="h-16" />
      ) : rows.length === 0 ? (
        <p className="text-body text-muted-foreground">{msg.no_connected_apps()}</p>
      ) : (
        <List>
          {rows.map((a) => (
            <ListRow
              key={a.client}
              icon={<Blocks aria-hidden className="size-5 shrink-0 text-muted-foreground" />}
              title={<span title={a.client}>{labelOf(a)}</span>}
              sub={
                <span className="whitespace-normal">
                  {[
                    msg.app_reaches({ what: list(a.resources.map((r) => RESOURCES[r]())) }),
                    msg.last_active({ when: ago(a.lastUsed) }),
                    msg.app_approved({ date: new Date(a.grantedAt).toLocaleDateString(getLocale()) }),
                  ].join(" · ")}
                  {/* A permission's own words carry commas, so they are not a list. */}
                  <span className="block">{a.scopes.map((s) => PERMISSIONS[s]()).join(" · ")}</span>
                </span>
              }
            >
              <ConfirmDialog
                title={msg.revoke_app_q({ host: labelOf(a) })}
                cancel={msg.cancel()}
                confirm={msg.revoke()}
                onConfirm={() => void revoke(a)}
              >
                <Button size="sm" variant="outline" loading={busy === a.client}>
                  {msg.revoke()}
                </Button>
              </ConfirmDialog>
            </ListRow>
          ))}
        </List>
      )}
    </>
  );
};

// The TVs signed in as this user, each a token family the daemon can cut,
// then the apps outside Skoop that may use the account.
export const DevicesTab = () => {
  const [rows, , reload] = useFetched(() => me.devices());
  const [busy, run] = useTasks<string>();
  const revoke = (family: string) =>
    run(
      family,
      () => me.revokeDevice(family),
      () => {
        toast.success(msg.device_signed_out());
        reload();
      },
    );
  return (
    <div className="space-y-4">
      <p className="text-body text-muted-foreground">{msg.devices_intro({ minutes: 15 })}</p>
      {rows === undefined ? (
        <Skeleton className="h-16" />
      ) : rows.length === 0 ? (
        <p className="text-body text-muted-foreground">{msg.no_devices()}</p>
      ) : (
        <List>
          {rows.map((d) => (
            <ListRow
              key={d.family}
              icon={<Tv aria-hidden className="size-5 shrink-0 text-muted-foreground" />}
              title={d.device?.name ?? "Skoop TV"}
              sub={[d.device?.model, msg.last_active({ when: ago(d.lastActive) })].filter(Boolean).join(" · ")}
            >
              <Button size="sm" variant="outline" loading={busy === d.family} onClick={() => void revoke(d.family)}>
                {msg.sign_out_device()}
              </Button>
            </ListRow>
          ))}
        </List>
      )}
      <Button asChild size="sm" variant="outline">
        <Link href={ACTIVATE}>
          <Tv aria-hidden className="size-4" /> {msg.sign_in_a_tv()}
        </Link>
      </Button>
      <ConnectedApps />
    </div>
  );
};
