import { CircleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { can } from "@/auth";
import { settingsPath } from "@/components/settings/Settings";
import { Button } from "@/components/ui/button";
import { m as msg } from "@/paraglide/messages";
import type { Check, HealthReport, LibraryView } from "@skoop/contract";
import { health, roots } from "@/api/settings";

// What blocks downloads on a fresh install, for whoever can fix it. Reads the
// daemon's local checks (no third-party calls) and goes away once they pass.
// The web counterpart of the "needed before skoop download works" line in `init`.
const Row = ({ check, configFile, library }: { check: Check; configFile: string; library?: LibraryView }) => {
  const [, navigate] = useLocation();
  if (check.name === "indexers")
    return (
      <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="min-w-0 flex-1">
          <strong className="font-medium">{msg.no_indexer_yet()}</strong>
          <span className="text-muted-foreground"> — {msg.no_indexer_yet_detail()}</span>
        </span>
        <Button size="sm" onClick={() => navigate(settingsPath("indexers"))}>
          {msg.add_an_indexer()}
        </Button>
      </li>
    );
  const key = check.name === "movies" || check.name === "series" ? check.name : undefined;
  const source = key ? library?.[key].source : undefined;
  const editable = source === "web" || source === "default";
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span className="min-w-0 flex-1">
        <strong className="font-medium">
          {msg.kind_folder({ kind: key === "movies" ? msg.movies() : key === "series" ? msg.series() : check.name })}
        </strong>
        <span className="text-muted-foreground">
          {" "}
          — {check.detail}.
          {editable ? null : source === "env" ? (
            <>
              {" "}
              {msg.set_by()} <code className="text-xs">SKOOP_LIBRARY__{check.name.toUpperCase()}</code>;{" "}
              {msg.change_there_and_restart()}
            </>
          ) : (
            <>
              {" "}
              {msg.set_in_word()} <code className="text-xs">{configFile}</code>; {msg.change_there_and_restart()}
            </>
          )}
        </span>
      </span>
      {editable && (
        <Button size="sm" onClick={() => navigate(settingsPath("system"))}>
          {msg.set_folder()}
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
    void health(false).then((r) => {
      if (r.ok) setReport(r.data);
    });
    void roots.get().then((r) => {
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
        <CircleAlert aria-hidden className="size-4 text-destructive" /> {msg.finish_setting_up()}
      </h2>
      <ul className="space-y-1.5">
        {blocked.map((c) => (
          <Row key={c.name} check={c} configFile={report.instance.configFile} library={library} />
        ))}
      </ul>
    </section>
  );
};
