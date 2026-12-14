import { Button } from "@/shared/ui/button";
import { useFetched, useTask } from "@/shared/hooks";
import { Skeleton } from "@/shared/ui/skeleton";
import { m as msg } from "@/paraglide/messages";
import { desktop } from "@/player/native";
import { attemptAsync } from "@skoop/std/result";

const shell = (cmd: "server_info" | "switch_server") =>
  attemptAsync("desktop", Promise.resolve(desktop()?.core?.invoke?.(cmd, {})));

const serverOf = (v: unknown) => {
  if (typeof v !== "object" || v === null) return undefined;
  const o: Record<string, unknown> = { ...v };
  return typeof o.url === "string" ? { local: o.mode === "this-computer", url: o.url } : undefined;
};

// Which server this app talks to; the shell's own page picks another.
export const ServerTab = () => {
  const [server] = useFetched(() => shell("server_info").map(serverOf));
  const [busy, task] = useTask();
  if (!server) return <Skeleton className="h-16" />;
  return (
    <div className="space-y-4">
      <div>
        <p className="text-sm">{server.local ? msg.on_this_computer() : msg.connected_to({ url: server.url })}</p>
        {server.local && <p className="mt-1 text-xs text-muted-foreground">{msg.on_this_computer_hint()}</p>}
      </div>
      <Button size="sm" variant="outline" loading={busy} onClick={() => void task(() => shell("switch_server"))}>
        {msg.change_server()}
      </Button>
    </div>
  );
};
