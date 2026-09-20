import { CircleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { api, type Check, type HealthReport, type LibraryView } from "@/api";
import { can } from "@/auth";
import { settingsPath } from "@/components/settings/Settings";
import { Button } from "@/components/ui/button";

// What blocks downloads on a fresh install, for whoever can fix it. Reads the
// daemon's local checks (no third-party calls) and goes away once they pass.
// The web counterpart of the "needed before skoop get works" line in `init`.
const Row = ({ check, configFile, library }: { check: Check; configFile: string; library?: LibraryView }) => {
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
  const key = check.name === "movies" || check.name === "shows" ? check.name : undefined;
  const source = key ? library?.[key].source : undefined;
  const editable = source === "web" || source === "default";
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="min-w-0 flex-1">
        <strong className="font-medium">
          {key === "movies" ? "Movies" : key === "shows" ? "Shows" : check.name} folder
        </strong>
        <span className="text-muted-foreground">
          {" "}
          — {check.detail}.
          {editable ? null : source === "env" ? (
            <>
              {" "}
              Set by <code className="text-xs">SKOOP_LIBRARY__{check.name.toUpperCase()}</code>; change it there and
              restart the daemon.
            </>
          ) : (
            <>
              {" "}
              Set in <code className="text-xs">{configFile}</code>; change it there and restart the daemon.
            </>
          )}
        </span>
      </span>
      {editable && (
        <Button size="sm" onClick={() => navigate(settingsPath("system"))}>
          Set folder
        </Button>
      )}
    </li>
  );
};

export const Setup = ({ refreshKey }: { refreshKey: unknown }) => {
  const [report, setReport] = useState<HealthReport>();
  const [library, setLibrary] = useState<LibraryView>();
  const allowed = can("settings:read");
  useEffect(() => {
    if (!allowed) return;
    void api.health(false).then((r) => {
      if (r.ok) setReport(r.data);
    });
    void api.roots.get().then((r) => {
      if (r.ok) setLibrary(r.data);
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
          <Row key={c.name} check={c} configFile={report.instance.configFile} library={library} />
        ))}
      </ul>
    </section>
  );
};
