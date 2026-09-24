import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/shared/ui/button";
import { useFetched, useTask } from "@/shared/hooks";
import { Locked } from "@/shared/ui/field";
import { Skeleton } from "@/shared/ui/skeleton";
import { m as msg } from "@/paraglide/messages";
import { PathInput } from "./PathInput";
import type { LibraryView } from "@skoop/contract";
import { roots } from "@/api/settings";

const NAME = { movies: msg.movies, series: msg.series };

const KEYS = ["movies", "series"] as const;
const lockedBy = (key: (typeof KEYS)[number], source: LibraryView["movies"]["source"]) =>
  source === "env" ? `SKOOP_LIBRARY__${key.toUpperCase()}` : source === "config" ? "config.toml" : undefined;

export const LibraryTab = () => {
  const [view, setView] = useFetched(() => roots.get());
  // The folders the user edited; the rest show what is saved.
  const [edits, setDraft] = useState<Partial<Record<(typeof KEYS)[number], string>>>({});
  const [busy, run] = useTask();
  if (!view) return <Skeleton className="h-24" />;
  const draft = (k: (typeof KEYS)[number]) => edits[k] ?? view[k].path;
  const changed = KEYS.filter((k) => draft(k) !== view[k].path && !lockedBy(k, view[k].source));
  const save = () =>
    run(
      () => roots.set(Object.fromEntries(changed.map((k) => [k, draft(k)]))),
      (v) => {
        setView(v);
        setDraft({});
        toast.success(msg.library_folders_saved());
      },
    );
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-[auto_1fr] items-start gap-x-4 gap-y-2 text-sm">
        {KEYS.map((k) => {
          const locked = lockedBy(k, view[k].source);
          return (
            <div key={k} className="contents">
              <span aria-hidden className="pt-2 text-muted-foreground">
                {NAME[k]()}
              </span>
              <div className="flex items-start gap-2">
                <PathInput
                  label={msg.kind_folder({ kind: NAME[k]().toLowerCase() })}
                  value={draft(k)}
                  onChange={(next) => setDraft((d) => ({ ...d, [k]: next }))}
                  readOnly={locked !== undefined}
                />
                {locked && (
                  <Locked tip={msg.set_in_edit_there({ where: locked })} label={msg.set_in({ where: locked })} />
                )}
              </div>
            </div>
          );
        })}
      </div>
      {KEYS.some((k) => !lockedBy(k, view[k].source)) && (
        <div className="flex justify-end">
          <Button size="sm" disabled={!changed.length} loading={busy} onClick={() => void save()}>
            {msg.save()}
          </Button>
        </div>
      )}
    </div>
  );
};
