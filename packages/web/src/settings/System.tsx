import { RefreshCw } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { Button } from "@/shared/ui/button";
import { useTask } from "@/shared/hooks";
import { Eyebrow } from "@/shared/ui/eyebrow";
import { List } from "@/shared/ui/list";
import { Skeleton } from "@/shared/ui/skeleton";
import { StatusIcon } from "@/shared/ui/status";
import { ago, cap } from "@/shared/format";
import { m as msg } from "@/paraglide/messages";
import type { Check, HealthReport } from "@skoop/contract";
import { health } from "@/api/settings";

const Mark = ({ ok }: { ok: Check["ok"] }) =>
  ok === true ? (
    <StatusIcon status="ok" label={msg.check_ok()} />
  ) : ok === "warn" ? (
    <StatusIcon status="warn" label={msg.check_warning()} />
  ) : (
    <StatusIcon status="bad" label={msg.state_failed()} />
  );

// "3 ok" when a section is clean, otherwise only what is wrong with it.
const Tally = ({ checks }: { checks: Check[] }) => {
  const failed = checks.filter((c) => c.ok === false).length;
  const warned = checks.filter((c) => c.ok === "warn").length;
  return (
    <span className="ml-2 font-normal normal-case tracking-normal">
      {failed ? <span className="text-destructive">{msg.n_failed({ count: failed })}</span> : null}
      {failed && warned ? ", " : null}
      {warned ? <span className="text-warning">{msg.n_warned({ count: warned })}</span> : null}
      {!failed && !warned ? msg.n_ok({ count: checks.length }) : null}
    </span>
  );
};

// Loads with what the daemon knows on its own; every configured service is
// called only when asked, since that can take a while and hits third parties.
export const SystemTab = () => {
  const [report, setReport] = useState<{ data: HealthReport; remote: boolean }>();
  const [busy, task] = useTask();
  const run = (remote: boolean) =>
    task(
      () => health(remote),
      (data) => setReport({ data, remote }),
    );
  const onMount = useEffectEvent(() => void run(false));
  useEffect(() => onMount(), []);
  if (!report) return <Skeleton className="h-48" />;
  const { instance, checks, at } = report.data;
  const groups = [...Map.groupBy(checks, (c) => c.group ?? "other")];
  const failed = checks.filter((c) => c.ok === false).length;
  const warned = checks.filter((c) => c.ok === "warn").length;
  const rows: [string, string][] = [
    [msg.version(), instance.version],
    [msg.web_version(), instance.webVersion],
    [msg.process(), msg.pid_up_since({ pid: instance.pid, since: ago(instance.startedAt) })],
    [msg.listening(), instance.listen],
    [msg.config(), instance.configFile],
    [msg.database(), instance.dbFile],
  ];
  return (
    <div className="space-y-6">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg border p-3 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="truncate font-mono text-xs leading-5" title={v}>
              {v}
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex items-center justify-between gap-3">
        <div className="text-sm text-muted-foreground" role="status">
          {failed ? (
            <span className="text-destructive">{msg.n_failed({ count: failed })}</span>
          ) : report.remote ? (
            msg.all_checks_pass()
          ) : (
            msg.local_checks_pass()
          )}
          {warned ? `, ${msg.n_warned({ count: warned })}` : ""} · {msg.ran_ago({ ago: ago(at) })}
        </div>
        <Button size="sm" variant="outline" loading={busy} icon={<RefreshCw />} onClick={() => void run(true)}>
          {msg.check_services()}
        </Button>
      </div>
      {groups.map(([group, xs]) => (
        <section key={group} aria-label={group}>
          <Eyebrow className="mb-1.5">
            {cap(group)}
            <Tally checks={xs} />
          </Eyebrow>
          <List>
            {(xs ?? []).map((c, i) => (
              <li key={`${c.name}-${i}`} className="flex items-start gap-3 px-3 py-2 text-sm">
                <Mark ok={c.ok} />
                <span className="w-24 shrink-0 font-medium">{c.name}</span>
                <span className="min-w-0 flex-1 break-words text-muted-foreground">
                  {c.detail}
                  {c.required && c.ok === false ? (
                    <span className="ml-2 rounded bg-destructive/10 px-1.5 py-0.5 text-[11px] text-destructive">
                      {msg.needed_for_downloads()}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </List>
        </section>
      ))}
    </div>
  );
};
