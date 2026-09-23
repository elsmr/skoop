import { Loader2, Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, type LibraryView } from "@/api";
import { Tip } from "@/components/Shortcuts";
import { Button } from "@/components/ui/button";
import { m as msg } from "@/paraglide/messages";
import { PathInput } from "./PathInput";

const NAME = { movies: msg.movies, series: msg.series };

const KEYS = ["movies", "series"] as const;
const lockedBy = (key: (typeof KEYS)[number], source: LibraryView["movies"]["source"]) =>
  source === "env" ? `SKOOP_LIBRARY__${key.toUpperCase()}` : source === "config" ? "config.toml" : undefined;

export const LibraryTab = () => {
  const [view, setView] = useState<LibraryView>();
  const [draft, setDraft] = useState<Record<(typeof KEYS)[number], string>>({ movies: "", series: "" });
  const [busy, setBusy] = useState(false);
  const load = (v: LibraryView) => {
    setView(v);
    setDraft({ movies: v.movies.path, series: v.series.path });
  };
  useEffect(() => {
    void api.roots.get().then((r) => (r.ok ? load(r.data) : toast.error(r.error.message)));
  }, []);
  if (!view) return <div className="shimmer h-24 rounded-lg" />;
  const changed = KEYS.filter((k) => draft[k] !== view[k].path && !lockedBy(k, view[k].source));
  const save = async () => {
    setBusy(true);
    const r = await api.roots.set(Object.fromEntries(changed.map((k) => [k, draft[k]])));
    setBusy(false);
    if (!r.ok) return toast.error(r.error.message);
    load(r.data);
    toast.success(msg.library_folders_saved());
  };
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
                  value={draft[k]}
                  onChange={(next) => setDraft((d) => ({ ...d, [k]: next }))}
                  readOnly={locked !== undefined}
                />
                {locked && (
                  <Tip label={msg.set_in_edit_there({ where: locked })}>
                    <span className="flex size-9 items-center justify-center text-muted-foreground" tabIndex={0}>
                      <Lock aria-label={msg.set_in({ where: locked })} className="size-4" />
                    </span>
                  </Tip>
                )}
              </div>
            </div>
          );
        })}
      </div>
      {KEYS.some((k) => !lockedBy(k, view[k].source)) && (
        <div className="flex justify-end">
          <Button size="sm" disabled={!changed.length || busy} onClick={() => void save()}>
            {busy && <Loader2 className="size-4 animate-spin" />} {msg.save()}
          </Button>
        </div>
      )}
    </div>
  );
};
