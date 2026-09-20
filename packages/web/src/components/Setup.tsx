import { CircleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { api, type Check, type HealthReport } from "@/api";
import { can } from "@/auth";
import { settingsPath } from "@/components/settings/Settings";
import { Button } from "@/components/ui/button";

// What blocks downloads on a fresh install, for whoever can fix it. Reads the
// daemon's local checks (no third-party calls) and goes away once they pass.
// The web counterpart of the "needed before skoop get works" line in `init`.
const Row = ({ check, configFile }: { check: Check; configFile: string }) => {
  const [, navigate] = useLocation();
  if (check.name === "indexers")
    return (
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1">
          <strong className="font-medium">No indexer yet</strong>
          <span className="text-muted-foreground"> — nothing to search releases on. None are bundled.</span>
        </span>
        <Button size="sm" onClick={() => navigate(settingsPath("indexers"))}>
          Add an indexer
        </Button>
      </li>
    );
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="min-w-0 flex-1">
        <strong className="font-medium">
          {check.name === "movies" ? "Movies" : check.name === "shows" ? "Shows" : check.name} folder
        </strong>
        <span className="text-muted-foreground">
          {" "}
          — {check.detail}. Set <code className="text-xs">[library]</code> in{" "}
          <code className="text-xs">{configFile}</code> or{" "}
          <code className="text-xs">SKOOP_LIBRARY__{check.name.toUpperCase()}</code>, then restart the daemon.
        </span>
      </span>
    </li>
  );
};

export const Setup = ({ refreshKey }: { refreshKey: unknown }) => {
  const [report, setReport] = useState<HealthReport>();
  const allowed = can("settings:read");
  useEffect(() => {
    if (!allowed) return;
    void api.health(false).then((r) => {
      if (r.ok) setReport(r.data);
    });
  }, [allowed, refreshKey]);
  const blocked = report?.checks.filter((c) => c.required && c.ok === false) ?? [];
  if (!report || !blocked.length) return null;
  return (
    <section
      aria-labelledby="h-setup"
      className="mb-6 rounded-lg border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm"
    >
      <h2 id="h-setup" className="mb-2 flex items-center gap-2 font-medium">
        <CircleAlert aria-hidden className="size-4 text-destructive" /> Finish setting up
      </h2>
      <ul className="space-y-1.5">
        {blocked.map((c) => (
          <Row key={c.name} check={c} configFile={report.instance.configFile} />
        ))}
      </ul>
    </section>
  );
};
