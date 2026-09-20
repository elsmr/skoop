import { Loader2, Lock } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, type LibraryView } from "@/api";
import { Tip } from "@/components/Shortcuts";
import { Button } from "@/components/ui/button";
import { PathInput } from "./PathInput";

const KEYS = ["movies", "shows"] as const;
const lockedBy = (key: (typeof KEYS)[number], source: LibraryView["movies"]["source"]) =>
  source === "env" ? `SKOOP_LIBRARY__${key.toUpperCase()}` : source === "config" ? "config.toml" : undefined;

export const LibraryTab = () => {
  const [view, setView] = useState<LibraryView>();
  const [draft, setDraft] = useState<Record<(typeof KEYS)[number], string>>({ movies: "", shows: "" });
  const [busy, setBusy] = useState(false);
  const load = (v: LibraryView) => {
    setView(v);
    setDraft({ movies: v.movies.path, shows: v.shows.path });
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
    toast.success("Library folders saved");
  };
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-[auto_1fr] items-start gap-x-4 gap-y-2 text-sm">
        {KEYS.map((k) => {
          const locked = lockedBy(k, view[k].source);
          return (
            <div key={k} className="contents">
              <span aria-hidden className="pt-2 capitalize text-muted-foreground">
                {k}
              </span>
              <div className="flex items-start gap-2">
                <PathInput
                  label={`${k} folder`}
                  value={draft[k]}
                  onChange={(next) => setDraft((d) => ({ ...d, [k]: next }))}
                  readOnly={locked !== undefined}
                />
                {locked && (
                  <Tip label={`Set in ${locked}; edit it there`}>
                    <span className="flex size-9 items-center justify-center text-muted-foreground" tabIndex={0}>
                      <Lock aria-label={`Set in ${locked}`} className="size-4" />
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
            {busy && <Loader2 className="size-4 animate-spin" />} Save
          </Button>
        </div>
      )}
    </div>
  );
};
