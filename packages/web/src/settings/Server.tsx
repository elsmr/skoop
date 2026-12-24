import { Button, Skeleton, Text } from "@skoop/ui";
import { useFetched, useTask } from "@/shared/hooks";
import { m as msg } from "@/paraglide/messages";
import { shell, shellServer } from "@/player/native";

// Which server this app talks to; the shell's own page picks another.
export const ServerTab = () => {
  const [server] = useFetched(shellServer);
  const [busy, task] = useTask();
  if (!server) return <Skeleton className="h-16" />;
  return (
    <div className="space-y-4">
      <div>
        <Text>{server.local ? msg.on_this_computer() : msg.connected_to({ url: server.url })}</Text>
        {server.local && <p className="mt-1 text-2xs text-muted-foreground">{msg.on_this_computer_hint()}</p>}
      </div>
      <Button size="sm" variant="outline" loading={busy} onClick={() => void task(() => shell("switch_server"))}>
        {msg.change_server()}
      </Button>
    </div>
  );
};
