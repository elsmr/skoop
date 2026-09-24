import { ChevronDown } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { Link } from "wouter";
import type { Candidates } from "@/api";
import { can } from "@/auth";
import { settingsPath } from "@/components/settings/Settings";
import { Button } from "@/components/ui/button";
import { List } from "@/components/ui/list";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { gb } from "@/model";
import { m as msg } from "@/paraglide/messages";
import type { Scored } from "@skoop/contract";

export const releaseKey = (r: Scored["release"]) => r.infoHash?.toLowerCase() ?? r.title;

// Nothing to offer: say which of the three reasons, and where to fix it.
const NoCandidates = ({ c }: { c: Candidates }) => {
  const failed = c.outcomes.filter((o) => o.error);
  const noIndexers = c.outcomes.length === 0;
  const fix = can("settings:write") ? (
    <Link href={settingsPath("indexers")} className="underline underline-offset-2">
      {msg.settings_indexers()}
    </Link>
  ) : (
    msg.ask_owner_for_indexer()
  );
  return (
    <div role="status" className="space-y-1.5 rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
      <div className="text-foreground">{c.reason ?? msg.nothing_found()}</div>
      {noIndexers && (
        <div>
          {msg.nowhere_to_search()} {fix}.
        </div>
      )}
      {!noIndexers && failed.length > 0 && (
        <ul className="space-y-0.5">
          {failed.map((o) => (
            <li key={o.indexer} className="truncate">
              <span className="font-medium text-foreground">{o.indexer}</span>: {o.error}
            </li>
          ))}
        </ul>
      )}
      {!noIndexers && failed.length === c.outcomes.length && (
        <div>
          {msg.check_them_in()} {fix}.
        </div>
      )}
      {!noIndexers && failed.length < c.outcomes.length && (
        <div>{msg.searched_n_indexers({ count: c.outcomes.length - failed.length })}</div>
      )}
    </div>
  );
};

const Candidate = ({ s, onPick, busy }: { s: Scored; onPick: (key: string) => void; busy?: string }) => {
  const key = releaseKey(s.release);
  return (
    <li className={cn("flex items-center gap-3 px-3 py-2", s.rejected && "opacity-60")}>
      <span className="w-8 shrink-0 text-right font-medium tabular-nums">{s.rejected ? "✗" : s.score}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate font-mono text-[11px]">{s.release.title}</div>
        <div className="truncate text-muted-foreground">
          {s.rejected ?? s.reasons.join(" · ")}
          {s.release.sizeBytes ? ` · ${gb(s.release.sizeBytes)}` : ""}
          {s.release.seeders !== undefined ? ` · ${msg.n_seeders({ count: s.release.seeders })}` : ""}
        </div>
      </div>
      <Button
        size="xs"
        variant="outline"
        disabled={busy !== undefined}
        loading={busy === key}
        onClick={() => onPick(key)}
      >
        {msg.use()}
      </Button>
    </li>
  );
};

// What the profile accepts, then what it turned away behind a disclosure;
// either can be picked by hand.
export const CandidateList = ({ c, onPick, busy }: { c: Candidates; onPick: (key: string) => void; busy?: string }) => {
  const ok = c.candidates.filter((s) => !s.rejected).slice(0, 15);
  const out = c.candidates.filter((s) => s.rejected).slice(0, 25);
  if (c.candidates.length === 0) return <NoCandidates c={c} />;
  return (
    <div className="space-y-2 text-xs">
      {ok.length > 0 ? (
        <List>
          {ok.map((s) => (
            <Candidate key={releaseKey(s.release)} s={s} onPick={onPick} busy={busy} />
          ))}
        </List>
      ) : (
        <NoCandidates c={c} />
      )}
      {out.length > 0 && (
        <details className="group">
          <summary className="flex cursor-pointer select-none items-center gap-1.5 py-1 text-muted-foreground hover:text-foreground">
            <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
            {msg.n_outside_this_profile({ count: out.length })}
          </summary>
          <List className="mt-1">
            {out.map((s) => (
              <Candidate key={releaseKey(s.release)} s={s} onPick={onPick} busy={busy} />
            ))}
          </List>
        </details>
      )}
    </div>
  );
};

// A movie's releases, opened under the header: a placeholder while they are
// fetched, then how many the profile accepts and the list.
export const CandidatesPanel = ({
  cands,
  profile,
  busy,
  onPick,
}: {
  // Unset while closed; `data` unset while loading.
  cands?: { data?: Candidates };
  profile?: string;
  busy?: string;
  onPick: (key: string) => void;
}) => (
  <AnimatePresence initial={false}>
    {cands && (
      <m.div
        key="cands"
        initial={{ opacity: 0, height: 0 }}
        animate={{ opacity: 1, height: "auto" }}
        exit={{ opacity: 0, height: 0 }}
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
        className="overflow-hidden"
      >
        {cands.data ? (
          <>
            {cands.data.candidates.length > 0 && (
              <div className="mb-2 text-xs text-muted-foreground">
                {profile} ·{" "}
                {msg.k_of_n_acceptable({
                  k: cands.data.candidates.filter((c) => !c.rejected).length,
                  n: cands.data.candidates.length,
                })}
              </div>
            )}
            <CandidateList c={cands.data} busy={busy} onPick={onPick} />
          </>
        ) : (
          <Skeleton className="h-24" />
        )}
      </m.div>
    )}
  </AnimatePresence>
);
