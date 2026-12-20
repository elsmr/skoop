import type { MediaItem, OrganizeProgress, OrganizeProposal, OrganizeResult } from "@skoop/contract";
import { ArrowRight, ChevronDown, TriangleAlert } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";
import { can } from "@/auth/session";
import { organize } from "@/api/settings";
import { useLive } from "@/api/status";
import { useFetched } from "@/shared/hooks";
import { Poster } from "@/shared/Poster";
import { Button } from "@/shared/ui/button";
import { Eyebrow } from "@/shared/ui/eyebrow";
import { Empty } from "@/shared/ui/list";
import { Screen } from "@/shared/ui/screen";
import { type Status, StatusIcon } from "@/shared/ui/status";
import { cn } from "@/shared/utils";
import { m as msg } from "@/paraglide/messages";
import { settingsPath } from "./Settings";

const ALREADY = "already organized";

// Paths as the daemon's filesystem spells them; shown relative to their library root.
const under = (root: string, path: string) => (path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path);
// A move's destination folder: the first segment under the root.
const folderOf = (root: string, dst: string) => under(root, dst).split("/")[0] ?? dst;
const named = (i: MediaItem) => (i.year ? `${i.title} (${i.year})` : i.title);

type Plan = {
  ready: OrganizeProposal[];
  choose: OrganizeProposal[];
  conflicts: { root: string; src: string; dst: string }[];
  other: { root: string; path: string; reason: string }[];
  already: number;
};

const grouped = (ps: OrganizeProposal[]): Plan => {
  const ready = ps.filter((p) => p.verified && p.moves.length > 0);
  const choose = ps.filter((p) => !p.verified && p.candidates.length > 0);
  const rest = ps.filter((p) => p.note !== ALREADY && !ready.includes(p) && !choose.includes(p));
  return {
    ready,
    choose,
    conflicts: ps.flatMap((p) => p.conflicts.map((c) => ({ root: p.entry.root, ...c }))),
    other: [
      ...rest
        .filter((p) => p.conflicts.length === 0)
        .map((p) => ({ root: p.entry.root, path: p.entry.path, reason: p.note ?? "" })),
      ...ps
        .filter((p) => p.note !== ALREADY)
        .flatMap((p) => p.skipped.map((s) => ({ root: p.entry.root, path: s.file, reason: s.reason }))),
    ],
    already: ps.filter((p) => p.note === ALREADY).length,
  };
};

// How an accepted entry stands while the apply runs: the daemon announces
// each as it starts, and again if it fails.
const stepOf = (events: OrganizeProgress[], path: string): Status => {
  if (events.some((e) => e.path === path && e.failure)) return "bad";
  const at = events.findLastIndex((e) => e.path === path);
  return at < 0 ? "off" : at === events.length - 1 ? "busy" : "ok";
};

const Section = ({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) => (
  <section className="space-y-2">
    <Eyebrow>{title}</Eyebrow>
    {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    <ul className="divide-y rounded-lg border">{children}</ul>
  </section>
);

const Tick = ({
  label,
  checked,
  disabled,
  step,
  onChange,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  step?: Status;
  onChange: (on: boolean) => void;
}) =>
  step ? (
    <StatusIcon status={step} className="mt-0.5" />
  ) : (
    <input
      type="checkbox"
      aria-label={label}
      className="mt-0.5 size-4 shrink-0 cursor-pointer accent-primary disabled:cursor-not-allowed"
      checked={checked}
      disabled={disabled}
      onChange={(e) => onChange(e.target.checked)}
    />
  );

const Path = ({ root, path, className }: { root: string; path: string; className?: string }) => (
  <div className={cn("truncate font-mono text-xs text-muted-foreground", className)} title={path}>
    {under(root, path)}
  </div>
);

const Summary = ({ result }: { result: OrganizeResult }) => {
  const root = (path: string) => path.slice(0, path.lastIndexOf("/"));
  const lines = [
    ...result.applied.map((a) => ({
      path: a.path,
      status: "ok" as const,
      text: a.item ? named(a.item) : msg.organize_applied({ count: 1 }),
    })),
    ...result.failed.map((f) => ({ path: f.path, status: "bad" as const, text: f.failure })),
    ...result.skipped.map((s) => ({ path: s.path, status: "off" as const, text: s.reason })),
  ];
  return (
    <section className="space-y-3" aria-live="polite">
      <p className="text-sm">
        {[
          msg.organize_applied({ count: result.applied.length }),
          msg.organize_failed({ count: result.failed.length }),
          msg.organize_skipped({ count: result.skipped.length }),
        ].join(" · ")}
      </p>
      {lines.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {lines.map((l) => (
            <li key={`${l.status}-${l.path}`} className="flex items-start gap-3 px-3 py-2.5">
              <StatusIcon status={l.status} className="mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="text-sm">{l.text}</div>
                <Path root={root(l.path)} path={l.path} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};

const Review = ({ onClose }: { onClose: () => void }) => {
  const [proposals, , reload] = useFetched(() => organize.plan());
  // What the user changed; a ready entry is in by default, one needing a choice once it has a pick.
  const [ticked, setTicked] = useState<Record<string, boolean>>({});
  const [picks, setPicks] = useState<Record<string, string>>({});
  // Set while an apply runs and after it: the progress the daemon sent for it.
  const [events, setEvents] = useState<OrganizeProgress[]>();
  const [result, setResult] = useState<OrganizeResult>();
  useEffect(
    () =>
      useLive.subscribe((s, prev) => {
        const e = s.organize;
        if (e && e !== prev.organize) setEvents((es) => es && [...es, e]);
      }),
    [],
  );
  if (!proposals)
    return (
      <Screen back={msg.settings()} onClose={onClose} width="2xl" className="pt-8">
        <h1 className="text-2xl font-semibold tracking-tight">{msg.organize()}</h1>
        <p className="mt-6 text-sm text-muted-foreground" aria-live="polite">
          {msg.organize_matching()}
        </p>
      </Screen>
    );
  const plan = grouped(proposals);
  const isOn = (p: OrganizeProposal) => ticked[p.entry.path] ?? (plan.ready.includes(p) || p.entry.path in picks);
  const accepted = [
    ...plan.ready.filter(isOn).map((p) => ({ path: p.entry.path })),
    ...plan.choose
      .filter((p) => isOn(p) && picks[p.entry.path] !== undefined)
      .map((p) => ({ path: p.entry.path, imdbId: picks[p.entry.path] })),
  ];
  const applying = events !== undefined && result === undefined;
  const step = (p: OrganizeProposal) =>
    events && accepted.some((a) => a.path === p.entry.path) ? stepOf(events, p.entry.path) : undefined;
  const last = events?.at(-1);
  const apply = async () => {
    setEvents([]);
    const r = await organize.apply(accepted);
    r.match(setResult, (f) => {
      setEvents(undefined);
      toast.error(f.message);
    });
  };
  const again = () => {
    setTicked({});
    setPicks({});
    setEvents(undefined);
    setResult(undefined);
    reload();
  };
  const tick = (path: string) => (on: boolean) => setTicked((t) => ({ ...t, [path]: on }));
  const nothing = !plan.ready.length && !plan.choose.length && !plan.conflicts.length && !plan.other.length;

  return (
    <Screen back={msg.settings()} onClose={onClose} width="2xl" className="space-y-6 pt-8">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">{msg.organize()}</h1>
        <p className="text-sm text-muted-foreground">
          {msg.organize_hint()} {!result && plan.already > 0 && msg.organize_already({ count: plan.already })}
        </p>
      </div>
      {result ? (
        <>
          <Summary result={result} />
          <div className="flex justify-end">
            <Button size="sm" variant="secondary" onClick={again}>
              {msg.organize_again()}
            </Button>
          </div>
        </>
      ) : nothing ? (
        <Empty>{msg.organize_nothing()}</Empty>
      ) : (
        <>
          {plan.ready.length > 0 && (
            <Section title={msg.organize_ready()}>
              {plan.ready.map((p) => (
                <li key={p.entry.path} className="flex items-start gap-3 px-3 py-2.5">
                  <Tick
                    label={p.item ? named(p.item) : p.guess}
                    checked={isOn(p)}
                    disabled={events !== undefined}
                    step={step(p)}
                    onChange={tick(p.entry.path)}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2 text-sm">
                      <span className="min-w-0 truncate font-medium">{p.item ? named(p.item) : p.guess}</span>
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                        {msg.files_count({ count: p.moves.length })}
                      </span>
                    </div>
                    <Path root={p.entry.root} path={p.entry.path} />
                    <div className="flex min-w-0 items-center gap-1 font-mono text-xs text-muted-foreground">
                      <ArrowRight aria-hidden className="size-3 shrink-0" />
                      <span className="truncate">{folderOf(p.entry.root, p.moves[0]?.dst ?? "")}</span>
                    </div>
                  </div>
                </li>
              ))}
            </Section>
          )}
          {plan.choose.length > 0 && (
            <Section title={msg.organize_choose()} hint={msg.organize_choose_hint()}>
              {plan.choose.map((p) => (
                <li key={p.entry.path} className="flex items-start gap-3 px-3 py-2.5">
                  <Tick
                    label={p.guess}
                    checked={isOn(p) && p.entry.path in picks}
                    disabled={events !== undefined || !(p.entry.path in picks)}
                    step={step(p)}
                    onChange={tick(p.entry.path)}
                  />
                  <div className="min-w-0 flex-1 space-y-2">
                    <div>
                      <div className="text-sm font-medium">{msg.organize_guess({ guess: p.guess })}</div>
                      <Path root={p.entry.root} path={p.entry.path} />
                    </div>
                    <fieldset className="grid gap-1 sm:grid-cols-2" disabled={events !== undefined}>
                      <legend className="sr-only">{p.guess}</legend>
                      {p.candidates.map((c) => (
                        <label
                          key={c.imdbId}
                          className="flex cursor-pointer items-center gap-2.5 rounded-md p-1.5 hover:bg-accent/50 has-[:checked]:bg-muted"
                        >
                          <input
                            type="radio"
                            name={p.entry.path}
                            className="size-4 shrink-0 cursor-pointer accent-primary"
                            checked={picks[p.entry.path] === c.imdbId}
                            onChange={() => {
                              setPicks((s) => ({ ...s, [p.entry.path]: c.imdbId }));
                              tick(p.entry.path)(true);
                            }}
                          />
                          <div className="w-8 shrink-0">
                            <Poster imdbId={c.imdbId} title={c.title} src={c.poster} className="rounded" />
                          </div>
                          <span className="min-w-0 truncate text-sm">{named(c)}</span>
                        </label>
                      ))}
                    </fieldset>
                  </div>
                </li>
              ))}
            </Section>
          )}
          {plan.conflicts.length > 0 && (
            <Section title={msg.organize_conflicts()} hint={msg.organize_conflicts_hint()}>
              {plan.conflicts.map((c) => (
                <li key={c.src} className="px-3 py-2.5">
                  <Path root={c.root} path={c.src} />
                  <div className="flex min-w-0 items-center gap-1 font-mono text-xs text-muted-foreground">
                    <ArrowRight aria-hidden className="size-3 shrink-0" />
                    <span className="truncate" title={c.dst}>
                      {under(c.root, c.dst)}
                    </span>
                  </div>
                </li>
              ))}
            </Section>
          )}
          {plan.other.length > 0 && (
            <details className="group">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-xs text-muted-foreground select-none [&::-webkit-details-marker]:hidden">
                {msg.organize_other({ count: plan.other.length })}
                <ChevronDown aria-hidden className="size-3.5 transition-transform group-open:rotate-180" />
              </summary>
              <ul className="mt-2 divide-y rounded-lg border">
                {plan.other.map((o) => (
                  <li key={o.path} className="px-3 py-2">
                    <Path root={o.root} path={o.path} />
                    <div className="text-xs">{o.reason}</div>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {(plan.ready.length > 0 || plan.choose.length > 0) && (
            <div className="space-y-3 border-t pt-4">
              <p className="flex gap-2 text-sm text-warning">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
                {msg.organize_warning()}
              </p>
              <div className="flex items-center justify-end gap-3">
                {applying && last && (
                  <span className="text-xs text-muted-foreground tabular-nums" aria-live="polite">
                    {msg.organize_progress({ done: last.done + 1, total: last.total })}
                  </span>
                )}
                <Button size="sm" disabled={accepted.length === 0} loading={applying} onClick={() => void apply()}>
                  {msg.organize_apply({ count: accepted.length })}
                </Button>
              </div>
            </div>
          )}
        </>
      )}
    </Screen>
  );
};

// Like a settings tab the session may not see, a session that may not change the library lands on General.
export const OrganizePage = ({ onClose }: { onClose: () => void }) => {
  const [, navigate] = useLocation();
  const allowed = can("library:write");
  useEffect(() => {
    if (!allowed) navigate(settingsPath(), { replace: true });
  }, [allowed, navigate]);
  return allowed ? <Review onClose={onClose} /> : null;
};
