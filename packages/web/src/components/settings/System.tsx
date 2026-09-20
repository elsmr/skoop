import { CheckCircle2, CircleAlert, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, type Check, type HealthReport } from "@/api";
import { Button } from "@/components/ui/button";
import { ago } from "@/model";
import { m as msg } from "@/paraglide/messages";

const Mark = ({ ok }: { ok: Check["ok"] }) =>
  ok === true ? (
    <CheckCircle2 aria-label={msg.check_ok()} className="size-4 shrink-0 text-success" />
  ) : ok === "warn" ? (
    <TriangleAlert aria-label={msg.check_warning()} className="size-4 shrink-0 text-warning" />
  ) : (
    <CircleAlert aria-label={msg.state_failed()} className="size-4 shrink-0 text-destructive" />
  );

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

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
  const [busy, setBusy] = useState(false);
  const run = async (remote: boolean) => {
    setBusy(true);
    const r = await api.health(remote);
    setBusy(false);
    if (r.ok) setReport({ data: r.data, remote });
    else toast.error(r.error.message);
  };
  useEffect(() => void run(false), []);
  if (!report) return <div className="shimmer h-48 rounded-lg" />;
  const { instance, checks, at } = report.data;
  const groups = [...Map.groupBy(checks, (c) => c.group ?? "other")];
  const failed = checks.filter((c) => c.ok === false).length;
  const warned = checks.filter((c) => c.ok === "warn").length;
  const rows: [string, string][] = [
    [msg.version(), instance.version],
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
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(true)}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {msg.check_services()}
        </Button>
      </div>
      {groups.map(([group, xs]) => (
        <section key={group} aria-label={group}>
          <h3 className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
            {cap(group)}
            <Tally checks={xs} />
          </h3>
          <ul className="divide-y rounded-lg border">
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
          </ul>
        </section>
      ))}
    </div>
  );
};
