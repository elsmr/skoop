import { FolderPlus, Trash2 } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { toast } from "sonner";
import { useLocation } from "wouter";
import { roots } from "@/api/settings";
import { okAsync } from "@skoop/std/result";
import { can } from "@/auth/session";
import { desktop, type PickedRoot, pickFolders, type ShellServer, shellServer } from "@/player/native";
import { ORGANIZE, WELCOME } from "@/routes";
import { Button } from "@/shared/ui/button";
import { Select } from "@/shared/ui/select";
import { useTask } from "@/shared/hooks";
import { cn } from "@/shared/utils";
import { m as msg } from "@/paraglide/messages";

type Fresh = NonNullable<ShellServer["fresh"]>;
type Choice = "fresh" | "media";

// Where the folders go when nothing of a kind was picked.
const library = (fresh: Fresh, choice: Choice, picked: PickedRoot[]) => {
  const of = (kind: PickedRoot["kind"]) => picked.filter((r) => r.kind === kind).map((r) => r.path);
  const pick = (kind: PickedRoot["kind"]) => (choice === "media" && of(kind).length > 0 ? of(kind) : [fresh[kind]]);
  return { movies: pick("movies"), series: pick("series") };
};

const Option = ({
  selected,
  title,
  hint,
  onSelect,
}: {
  selected: boolean;
  title: string;
  hint: string;
  onSelect: () => void;
}) => (
  <button
    type="button"
    role="radio"
    aria-checked={selected}
    onClick={onSelect}
    className={cn(
      "w-full rounded-xl border px-4 py-3 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring",
      selected ? "border-primary bg-primary/10" : "hover:bg-muted/50",
    )}
  >
    <div className="text-sm font-medium">{title}</div>
    <div className="mt-0.5 text-xs break-words text-muted-foreground">{hint}</div>
  </button>
);

const Picked = ({ rows, onChange }: { rows: PickedRoot[]; onChange: (next: PickedRoot[]) => void }) => (
  <ul className="space-y-2">
    {rows.map((root, i) => (
      <li key={root.path} className="space-y-1">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 text-sm break-all">{root.path}</span>
          <Select
            size="sm"
            className="w-28"
            aria-label={msg.kind_of_folder({ path: root.path })}
            value={root.kind}
            onChange={(e) =>
              onChange(rows.with(i, { ...root, kind: e.target.value === "series" ? "series" : "movies" }))
            }
          >
            <option value="movies">{msg.movies()}</option>
            <option value="series">{msg.series()}</option>
          </Select>
          <Button
            size="icon-sm"
            variant="ghost"
            className="text-muted-foreground hover:text-destructive"
            aria-label={msg.remove_name({ name: root.path })}
            onClick={() => onChange(rows.toSpliced(i, 1))}
          >
            <Trash2 className="size-4" />
          </Button>
        </div>
        {root.copies && <p className="text-xs text-muted-foreground">{msg.imports_copied()}</p>}
      </li>
    ))}
  </ul>
);

const Steps = ({ fresh }: { fresh: Fresh }) => {
  const [, navigate] = useLocation();
  const [choice, setChoice] = useState<Choice>("fresh");
  const [picked, setPicked] = useState<PickedRoot[]>([]);
  const [picking, pick] = useTask();
  const [saving, save] = useTask();
  const add = () =>
    pick(pickFolders, (found) =>
      setPicked((now) => [...now, ...found.filter((r) => !now.some((x) => x.path === r.path))]),
    );
  const media = () => {
    setChoice("media");
    if (picked.length === 0) void add();
  };
  const done = () =>
    save(
      () => roots.set(library(fresh, choice, picked)),
      () => navigate(choice === "media" ? ORGANIZE : "/", { replace: true }),
    );
  return (
    <main className="glow relative grid min-h-dvh place-items-center p-6">
      <div data-tauri-drag-region className="absolute inset-x-0 top-0 hidden h-(--toolbar-h) macos:block" />
      <div className="w-full max-w-md space-y-6 rounded-3xl border bg-background/60 px-8 pt-10 pb-8 shadow-xl glass">
        <div className="space-y-2 text-center">
          <h1 className="text-2xl font-semibold tracking-tight">{msg.your_media()}</h1>
          <p className="text-sm text-balance text-muted-foreground">{msg.your_media_lede()}</p>
        </div>
        <div role="radiogroup" aria-label={msg.your_media()} className="space-y-2">
          <Option
            selected={choice === "fresh"}
            title={msg.start_fresh()}
            hint={msg.start_fresh_hint({ movies: fresh.movies, series: fresh.series })}
            onSelect={() => setChoice("fresh")}
          />
          <Option
            selected={choice === "media"}
            title={msg.i_have_media()}
            hint={msg.i_have_media_hint()}
            onSelect={media}
          />
        </div>
        {choice === "media" && (
          <div className="space-y-3">
            <Picked rows={picked} onChange={setPicked} />
            <Button size="sm" variant="secondary" icon={<FolderPlus />} loading={picking} onClick={() => void add()}>
              {msg.add_folders()}
            </Button>
          </div>
        )}
        <Button
          size="lg"
          className="h-11 w-full text-base"
          disabled={choice === "media" && picked.length === 0}
          loading={saving}
          onClick={() => void done()}
        >
          {msg.continue()}
        </Button>
      </div>
    </main>
  );
};

// The desktop app's first run on its own server, right after the account:
// where the library lives. Elsewhere there is nothing to ask; home instead.
export const YourMediaPage = () => {
  const [, navigate] = useLocation();
  const [fresh, setFresh] = useState<Fresh | null>();
  useEffect(() => {
    void shellServer().match(
      (s) => setFresh(s?.local && s.fresh ? s.fresh : null),
      (f) => {
        toast.error(f.message);
        setFresh(null);
      },
    );
  }, []);
  useEffect(() => {
    if (fresh === null) navigate("/", { replace: true });
  }, [fresh, navigate]);
  return fresh ? <Steps fresh={fresh} /> : null;
};

const OFFERED = "skoop.your-media-offered";

// The step again for an owner on the built-in server whose library is still
// at the defaults (the app closed before it was answered). Once per launch:
// sessionStorage lasts as long as the app's window.
export const useOfferYourMedia = () => {
  const [path, navigate] = useLocation();
  const offer = useEffectEvent(() => {
    if (!desktop() || !can("settings:write") || path === WELCOME || sessionStorage.getItem(OFFERED)) return;
    sessionStorage.setItem(OFFERED, "1");
    void shellServer()
      .andThen((s) =>
        s?.local && s.fresh
          ? roots.get().map((v) => v.movies.source === "default" && v.series.source === "default")
          : okAsync(false),
      )
      .map((unset) => unset && navigate(WELCOME));
  });
  useEffect(() => offer(), []);
};
