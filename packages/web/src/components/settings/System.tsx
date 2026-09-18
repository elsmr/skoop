import { CheckCircle2, CircleAlert, Loader2, RefreshCw, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, type Check, type HealthReport } from "@/api";
import { Button } from "@/components/ui/button";
import { ago } from "@/model";

const Mark = ({ ok }: { ok: Check["ok"] }) =>
  ok === true ? (
    <CheckCircle2 aria-label="ok" className="size-4 shrink-0 text-success" />
  ) : ok === "warn" ? (
    <TriangleAlert aria-label="warning" className="size-4 shrink-0 text-warning" />
  ) : (
    <CircleAlert aria-label="failed" className="size-4 shrink-0 text-destructive" />
  );

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const HealthTab = () => {
  const [report, setReport] = useState<HealthReport>();
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    const r = await api.health();
    setBusy(false);
    if (r.ok) setReport(r.data);
    else toast.error(r.error.message);
  };
  useEffect(() => void run(), []);
  if (!report) return <div className="shimmer h-48 rounded-lg" />;
  const { instance, checks } = report;
  const groups = [...Map.groupBy(checks, (c) => c.group ?? "other")];
  const failed = checks.filter((c) => c.ok === false).length;
  const warned = checks.filter((c) => c.ok === "warn").length;
  const rows: [string, string][] = [
    ["Version", instance.version],
    ["Process", `pid ${instance.pid}, up since ${ago(instance.startedAt)}`],
    ["Listening", instance.listen],
    ["Config", instance.configFile],
    ["Database", instance.dbFile],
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
          {failed ? <span className="text-destructive">{failed} failed</span> : "All checks pass"}
          {warned ? `, ${warned} warned` : ""} · ran {ago(report.at)}
        </div>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void run()}>
          {busy ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} Run again
        </Button>
      </div>
      {groups.map(([group, xs]) => (
        <section key={group} aria-label={group}>
          <h3 className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">{cap(group)}</h3>
          <ul className="divide-y rounded-lg border">
            {(xs ?? []).map((c, i) => (
              <li key={`${c.name}-${i}`} className="flex items-start gap-3 px-3 py-2 text-sm">
                <Mark ok={c.ok} />
                <span className="w-24 shrink-0 font-medium">{c.name}</span>
                <span className="min-w-0 flex-1 break-words text-muted-foreground">{c.detail}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
};
