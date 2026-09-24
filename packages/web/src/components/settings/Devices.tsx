import { Tv } from "lucide-react";
import { toast } from "sonner";
import { Link } from "wouter";
import { api } from "@/api";
import { Button } from "@/components/ui/button";
import { useFetched, useTasks } from "@/lib/hooks";
import { List, ListRow } from "@/components/ui/list";
import { Skeleton } from "@/components/ui/skeleton";
import { ago } from "@/model";
import { m as msg } from "@/paraglide/messages";
import { ACTIVATE } from "@/routes";

// The TVs signed in as this user, each a token family the daemon can cut.
export const DevicesTab = () => {
  const [rows, , reload] = useFetched(() => api.me.devices());
  const [busy, run] = useTasks<string>();
  const revoke = (family: string) =>
    run(
      family,
      () => api.me.revokeDevice(family),
      () => {
        toast.success(msg.device_signed_out());
        reload();
      },
    );
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{msg.devices_intro({ minutes: 15 })}</p>
      {rows === undefined ? (
        <Skeleton className="h-16" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{msg.no_devices()}</p>
      ) : (
        <List>
          {rows.map((d) => (
            <ListRow
              key={d.family}
              icon={<Tv aria-hidden className="size-5 shrink-0 text-muted-foreground" />}
              title={d.device?.name ?? "skoop tv"}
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
    </div>
  );
};
