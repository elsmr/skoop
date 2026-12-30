import { useEffect, useEffectEvent, useState } from "react";
import { useLocation } from "wouter";
import { can } from "@/auth/session";
import { settingsPath } from "@/settings/Settings";
import { Button, Callout, CalloutTitle } from "@skoop/ui";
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
              {msg.set_by()} <code>SKOOP_LIBRARY__{check.name.toUpperCase()}</code>; {msg.change_there_and_restart()}
            </>
          ) : (
            <>
              {" "}
              {msg.set_in_word()} <code>{configFile}</code>; {msg.change_there_and_restart()}
            </>
          )}
        </span>
      </span>
      {editable && (
        <Button size="sm" onClick={() => navigate(settingsPath("library"))}>
          {msg.set_folder()}
        </Button>
      )}
    </li>
  );
};

// Above the home page's spotlight, which reaches up under the header.
const OVER_SPOTLIGHT = "relative z-(--z-raised) mb-6";

// Said where every owner comes by, from 30 days before: once it is over, nobody hears of it any more.
const ScimToken = ({ check }: { check: Check }) => (
  <Callout tone="warning" role="region" aria-labelledby="h-scim" className={OVER_SPOTLIGHT}>
    <CalloutTitle asChild>
      <h2 id="h-scim">{check.ok === false ? msg.scim_token_over() : msg.scim_token_soon()}</h2>
    </CalloutTitle>
    <p>{msg.scim_token_detail({ detail: check.detail ?? "" })}</p>
  </Callout>
);

export const Setup = () => {
  const [report, setReport] = useState<HealthReport>();
  const [library, setLibrary] = useState<LibraryView>();
  const allowed = can("settings:read");
  const load = useEffectEvent(() => {
    void health(false).map(setReport);
    void roots.get().map(setLibrary);
  });
  useEffect(() => {
    if (allowed) load();
  }, [allowed]);
  const blocked = report?.checks.filter((c) => c.required && c.ok === false) ?? [];
  const stuck = blocked.length > 0;
  // Folders get fixed outside the app too: a drive plugged in, a permission given.
  useEffect(() => {
    if (!stuck) return;
    const again = () => load();
    window.addEventListener("focus", again);
    return () => window.removeEventListener("focus", again);
  }, [stuck]);
  const token = report?.checks.find((c) => c.name === "scim token" && c.ok !== true);
  if (!report) return null;
  return (
    <>
      {token && <ScimToken check={token} />}
      {stuck && (
        <Callout tone="error" role="region" aria-labelledby="h-setup" className={OVER_SPOTLIGHT}>
          <CalloutTitle asChild>
            <h2 id="h-setup">{msg.finish_setting_up()}</h2>
          </CalloutTitle>
          <ul className="space-y-1.5">
            {blocked.map((c) => (
              <Row key={c.name} check={c} configFile={report.instance.configFile} library={library} />
            ))}
          </ul>
        </Callout>
      )}
    </>
  );
};
