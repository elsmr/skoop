import { FolderSync, Plus, Trash2 } from "lucide-react";
import { Link } from "wouter";
import { can } from "@/auth/session";
import { ORGANIZE } from "@/routes";
import { useState } from "react";
import { toast, Button, IconButton, Locked, Skeleton } from "@skoop/ui";
import { size } from "@/shared/format";
import { useFetched, useTask } from "@/shared/hooks";
import { m as msg } from "@/paraglide/messages";
import { PathInput } from "./PathInput";
import { Advanced, lockedBy, Setting, SettingsForm, SettingsPage, useStore } from "./Setting";
import type { LibraryFolder, LibraryView } from "@skoop/contract";
import { roots } from "@/api/settings";

const NAME = { movies: msg.movies, series: msg.series };

const KEYS = ["movies", "series"] as const;
type Key = (typeof KEYS)[number];
const lock = (key: Key, source: LibraryView["movies"]["source"]) =>
  source === "env" || source === "config"
    ? lockedBy({ source, where: `SKOOP_LIBRARY__${key.toUpperCase()}` })
    : undefined;

// Blank rows are ones the user added and left empty; they are not folders.
const cleaned = (paths: string[]) => paths.map((p) => p.trim()).filter(Boolean);
const same = (a: string[], b: string[]) => a.length === b.length && a.every((p, i) => p === b[i]);

const Folders = ({ view, setView }: { view: LibraryView | undefined; setView: (view: LibraryView) => void }) => {
  // The kinds the user edited; the rest show what is saved.
  const [edits, setDraft] = useState<Partial<Record<Key, string[]>>>({});
  const [busy, run] = useTask();
  if (!view) return <Skeleton className="h-24" />;
  const draft = (k: Key) => edits[k] ?? view[k].paths;
  const edit = (k: Key, paths: string[]) => setDraft((d) => ({ ...d, [k]: paths }));
  const changed = KEYS.filter((k) => !same(cleaned(draft(k)), view[k].paths) && !lock(k, view[k].source));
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
      <div className="grid grid-cols-[auto_1fr] items-start gap-x-4 gap-y-4 text-body">
        {KEYS.map((k) => {
          const locked = lock(k, view[k].source);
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
                        <IconButton
                          size="sm"
                          className="text-muted-foreground hover:text-destructive"
                          label={msg.remove_name({ name: path || label })}
                          onClick={() => edit(k, paths.toSpliced(i, 1))}
                        >
                          <Trash2 className="size-4" />
                        </IconButton>
                      )}
                    </div>
                  ))}
                  {!locked && (
                    <Button size="xs" variant="ghost" icon={<Plus />} onClick={() => edit(k, [...paths, ""])}>
                      {msg.add_folder()}
                    </Button>
                  )}
                </div>
                {locked && <Locked tip={locked} label={locked} />}
              </div>
            </div>
          );
        })}
      </div>
      <p className="text-2xs text-muted-foreground">{msg.library_folders_hint()}</p>
      {KEYS.some((k) => !lock(k, view[k].source)) && (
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
            <div className="text-body font-medium">{msg.organize()}</div>
            <p className="text-2xs text-muted-foreground">{msg.organize_hint()}</p>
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

const nameOf = (path: string) => path.split(/[\\/]/).findLast(Boolean) ?? path;
// By its own name where that tells it from the others. `chosen` may be on a
// drive that is not there now.
export const saveOptions = (folders: LibraryFolder[], chosen: unknown) => {
  const all =
    typeof chosen !== "string" || folders.some((f) => f.path === chosen)
      ? folders
      : [...folders, { path: chosen, usable: false, free: undefined }];
  const distinct = new Set(all.map((f) => nameOf(f.path).toLowerCase())).size === all.length;
  return all.map(({ path, usable, free }) => {
    const name = distinct ? nameOf(path) : path;
    return {
      value: path,
      label: !usable
        ? msg.save_to_gone({ name })
        : free === undefined
          ? name
          : msg.save_to_free({ name, free: size(free) }),
    };
  });
};

// Only a kind with several folders leaves something to choose.
const SaveTo = ({ view }: { view: LibraryView }) => {
  const { of } = useStore();
  const kinds = KEYS.flatMap((kind) => {
    const options = saveOptions(view[kind].folders ?? [], of(`disk.save_${kind}_to`).value);
    return options.length > 1 ? [{ kind, options }] : [];
  });
  return (
    kinds.length > 0 && (
      <SettingsForm title={msg.save_to()} about={msg.save_to_hint()}>
        {kinds.map(({ kind, options }) => (
          <Setting
            key={kind}
            k={`disk.save_${kind}_to`}
            label={NAME[kind]()}
            as="choice"
            options={[{ value: "", label: msg.save_to_auto() }, ...options]}
          />
        ))}
      </SettingsForm>
    )
  );
};

// As vocabulary/naming.ts in core fills them in.
const FIELDS = "title, year, imdb, tmdb, tvdb, ext";
const EPISODE_FIELDS = `series, s00e00, season, s00, episode, e00, episodeTitle, ${FIELDS}`;

export const LibraryTab = () => {
  const [view, setView] = useFetched(() => roots.get());
  return (
    <div className="space-y-8">
      <Folders view={view} setView={setView} />
      <SettingsPage>
        {view && <SaveTo view={view} />}
        <SettingsForm title={msg.naming_title()} about={msg.naming_hint()}>
          <Setting
            k="naming.preset"
            label={msg.naming_like()}
            as="choice"
            options={[
              { value: "jellyfin", label: "Jellyfin" },
              { value: "plex", label: "Plex" },
            ]}
          />
          <Advanced>
            <Setting
              k="naming.movie"
              label={msg.naming_movie()}
              hint={msg.naming_own_hint({ fields: FIELDS })}
              mono
              placeholder="{title | clean} ({year})/{title | clean} ({year}).{ext}"
            />
            <Setting
              k="naming.episode"
              label={msg.naming_episode()}
              hint={msg.naming_own_hint({ fields: EPISODE_FIELDS })}
              mono
              placeholder="{series | clean}/Season {s00}/{series | clean} {s00e00}.{ext}"
            />
            <Setting
              k="images.cache_mb"
              label={msg.images_cache()}
              hint={msg.images_cache_hint()}
              as="number"
              unit={msg.unit_mb()}
            />
          </Advanced>
        </SettingsForm>
      </SettingsPage>
    </div>
  );
};
