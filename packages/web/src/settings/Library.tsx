import { FolderSync, Plus, Trash2 } from "lucide-react";
import { Link } from "wouter";
import { can } from "@/auth/session";
import { ORGANIZE } from "@/routes";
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
type Key = (typeof KEYS)[number];
const lockedBy = (key: Key, source: LibraryView["movies"]["source"]) =>
  source === "env" ? `SKOOP_LIBRARY__${key.toUpperCase()}` : source === "config" ? "config.toml" : undefined;

// Blank rows are ones the user added and left empty; they are not folders.
const cleaned = (paths: string[]) => paths.map((p) => p.trim()).filter(Boolean);
const same = (a: string[], b: string[]) => a.length === b.length && a.every((p, i) => p === b[i]);

export const LibraryTab = () => {
  const [view, setView] = useFetched(() => roots.get());
  // The kinds the user edited; the rest show what is saved.
  const [edits, setDraft] = useState<Partial<Record<Key, string[]>>>({});
  const [busy, run] = useTask();
  if (!view) return <Skeleton className="h-24" />;
  const draft = (k: Key) => edits[k] ?? view[k].paths;
  const edit = (k: Key, paths: string[]) => setDraft((d) => ({ ...d, [k]: paths }));
  const changed = KEYS.filter((k) => !same(cleaned(draft(k)), view[k].paths) && !lockedBy(k, view[k].source));
  const save = () =>
    run(
      () => roots.set(Object.fromEntries(changed.map((k) => [k, cleaned(draft(k))]))),
      (v) => {
        setView(v);
        setDraft({});
        toast.success(msg.library_folders_saved());
      },
    );
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-[auto_1fr] items-start gap-x-4 gap-y-4 text-sm">
        {KEYS.map((k) => {
          const locked = lockedBy(k, view[k].source);
          const paths = draft(k);
          const label = msg.kind_folder({ kind: NAME[k]().toLowerCase() });
          return (
            <div key={k} className="contents">
              <span aria-hidden className="pt-2 text-muted-foreground">
                {NAME[k]()}
              </span>
              <div className="flex items-start gap-2">
                <div className="min-w-0 flex-1 space-y-2">
                  {paths.map((path, i) => (
                    <div key={i} className="flex items-start gap-2">
                      <PathInput
                        label={paths.length > 1 ? `${label} ${i + 1}` : label}
                        value={path}
                        onChange={(next) => edit(k, paths.with(i, next))}
                        readOnly={locked !== undefined}
                      />
                      {!locked && paths.length > 1 && (
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          className="text-muted-foreground hover:text-destructive"
                          aria-label={msg.remove_name({ name: path || label })}
                          onClick={() => edit(k, paths.toSpliced(i, 1))}
                        >
                          <Trash2 className="size-4" />
                        </Button>
                      )}
                    </div>
                  ))}
                  {!locked && (
                    <Button size="xs" variant="ghost" icon={<Plus />} onClick={() => edit(k, [...paths, ""])}>
                      {msg.add_folder()}
                    </Button>
                  )}
                </div>
                {locked && (
                  <Locked tip={msg.set_in_edit_there({ where: locked })} label={msg.set_in({ where: locked })} />
                )}
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-xs text-muted-foreground">{msg.library_folders_hint()}</p>
      {KEYS.some((k) => !lockedBy(k, view[k].source)) && (
        <div className="flex justify-end">
          <Button
            size="sm"
            disabled={!changed.length || changed.some((k) => cleaned(draft(k)).length === 0)}
            loading={busy}
            onClick={() => void save()}
          >
            {msg.save()}
          </Button>
        </div>
      )}
      {can("library:write") && (
        <div className="flex items-center gap-4 border-t pt-4">
          <div className="min-w-0 flex-1">
            <div className="text-sm font-medium">{msg.organize()}</div>
            <p className="text-xs text-muted-foreground">{msg.organize_hint()}</p>
          </div>
          <Button size="sm" variant="secondary" asChild>
            <Link href={ORGANIZE}>
              <FolderSync aria-hidden />
              {msg.organize_open()}
            </Link>
          </Button>
        </div>
      )}
    </div>
  );
};
