import { Button, IconButton, List, ListRow, Skeleton, Switch } from "@skoop/ui";
import { Check, X } from "lucide-react";
import { useFetched, useTasks } from "@/shared/hooks";
import { m as msg } from "@/paraglide/messages";
import { shell, type ShellServer, shellServer } from "@/player/native";

// The built-in server, as the shell names it beside the others' addresses.
const BUILTIN = "this-computer";
type Known = { name: string; url: string };
// `builtin`: whether it is on; undefined in a shell from before the list.
export type Servers = { builtin?: boolean; servers: Known[]; current?: string };

const known = (v: unknown): Known[] =>
  typeof v === "object" &&
  v !== null &&
  "name" in v &&
  typeof v.name === "string" &&
  "url" in v &&
  typeof v.url === "string"
    ? [{ name: v.name, url: v.url }]
    : [];

const listed = (v: unknown): Servers => {
  const o: { builtin?: unknown; servers?: unknown; current?: unknown } = typeof v === "object" && v !== null ? v : {};
  return {
    builtin: o.builtin === true,
    servers: Array.isArray(o.servers) ? o.servers.flatMap(known) : [],
    current: typeof o.current === "string" ? o.current : undefined,
  };
};

const onlyThis = (s: ShellServer | undefined): Servers =>
  !s || s.local
    ? { servers: [], current: s && BUILTIN }
    : { servers: [{ name: new URL(s.url).hostname, url: s.url }], current: s.url };

export const servers = () =>
  shell("connections")
    .map(listed)
    .orElse(() => shellServer().map(onlyThis));

// Whether there is a server to go to besides the one showing.
export const hasOthers = (list: Servers) =>
  list.servers.some((s) => s.url !== list.current) || (list.builtin === true && list.current !== BUILTIN);

// The servers this app has been connected to, which the shell keeps, so that
// each server's page shows the same ones.
export const ServerTab = () => {
  const [list, , reload] = useFetched(servers);
  const [busy, run] = useTasks<string>();
  if (!list) return <Skeleton className="h-16" />;
  const name = (server: string, label: string, address?: string) => {
    const text = (
      <>
        {label} {address && <span className="ml-1 text-meta text-muted-foreground">{address}</span>}
      </>
    );
    if (server === list.current) return <span aria-current="true">{text}</span>;
    return (
      <button
        type="button"
        disabled={busy !== undefined}
        onClick={() => void run(server, () => shell("switch_to", { server }))}
        className="w-full truncate rounded-sm text-left outline-none hover:underline focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset disabled:opacity-60"
      >
        {text}
      </button>
    );
  };
  const mark = (server: string) => (
    <Check aria-hidden className={server === list.current ? "size-4 text-primary" : "invisible size-4"} />
  );
  return (
    <div className="space-y-4">
      <List>
        {(list.builtin !== undefined || list.current === BUILTIN) && (
          <ListRow icon={mark(BUILTIN)} title={name(BUILTIN, msg.this_computer())}>
            {list.builtin !== undefined && (
              <Switch
                checked={list.builtin}
                disabled={busy !== undefined}
                label={msg.run_on_this_computer()}
                onChange={(on) => void run("builtin", () => shell("set_builtin", { on }), reload)}
              />
            )}
          </ListRow>
        )}
        {list.servers.map((s) => (
          <ListRow key={s.url} icon={mark(s.url)} title={name(s.url, s.name, s.url)}>
            {s.url !== list.current && (
              <IconButton
                size="sm"
                label={msg.forget_name({ name: s.name })}
                disabled={busy !== undefined}
                onClick={() => void run(s.url, () => shell("forget_server", { server: s.url }), reload)}
              >
                <X />
              </IconButton>
            )}
          </ListRow>
        ))}
      </List>
      <Button
        size="sm"
        variant="outline"
        disabled={busy !== undefined}
        onClick={() => void run("add", () => shell("switch_server", { add: true }))}
      >
        {msg.add_server()}
      </Button>
    </div>
  );
};
