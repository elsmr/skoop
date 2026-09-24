import type { DeviceSessionView } from "@skoop/contract/wire";
import { Loader2, Tv } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Link } from "wouter";
import { api } from "@/api";
import { Button } from "@/components/ui/button";
import { ago } from "@/model";
import { m as msg } from "@/paraglide/messages";
import { ACTIVATE } from "@/routes";

// The TVs signed in as this user, each a token family the daemon can cut.
export const DevicesTab = () => {
  const [rows, setRows] = useState<DeviceSessionView[]>();
  const [busy, setBusy] = useState<string>();
  const load = () => api.me.devices().then((r) => (r.ok ? setRows(r.data) : toast.error(r.error.message)));
  useEffect(() => void load(), []);
  const revoke = async (family: string) => {
    setBusy(family);
    const r = await api.me.revokeDevice(family);
    setBusy(undefined);
    if (!r.ok) return toast.error(r.error.message);
    toast.success(msg.device_signed_out());
    void load();
  };
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{msg.devices_intro({ minutes: 15 })}</p>
      {rows === undefined ? (
        <Loader2 aria-hidden className="size-4 animate-spin text-muted-foreground" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{msg.no_devices()}</p>
      ) : (
        <ul className="divide-y rounded-md border">
          {rows.map((d) => (
            <li key={d.family} className="flex items-center gap-3 p-3">
              <Tv aria-hidden className="size-5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">{d.device?.name ?? "skoop tv"}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {[d.device?.model, msg.last_active({ when: ago(d.lastActive) })].filter(Boolean).join(" · ")}
                </div>
              </div>
              <Button size="sm" variant="outline" disabled={busy === d.family} onClick={() => void revoke(d.family)}>
                {busy === d.family ? <Loader2 aria-hidden className="size-4 animate-spin" /> : msg.sign_out_device()}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Button asChild size="sm" variant="outline">
        <Link href={ACTIVATE}>
          <Tv aria-hidden className="size-4" /> {msg.sign_in_a_tv()}
        </Link>
      </Button>
    </div>
  );
};
