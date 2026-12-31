import { Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { type ReactNode, useState } from "react";
import {
  toast,
  Button,
  IconButton,
  Chip,
  ConfirmDialog,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Locked,
  Input,
  List,
  ListRow,
  Select,
  Skeleton,
} from "@skoop/ui";
import { SOURCE } from "@/shared/format";
import { Help } from "@/shared/Help";
import { useFetched, useTask } from "@/shared/hooks";
import { m as msg } from "@/paraglide/messages";
import type { ProfileLayer, QualityOverlay, QualityView } from "@skoop/contract";
import { quality, settings } from "@/api/settings";
import { useLive } from "@/api/status";
import { LanguageInput } from "./LanguageTags";
import { Advanced, lockedBy, NumberInput, SettingsPage, useStore } from "./Setting";

type Option<T extends string> = { value: T; label: string };
type Rules = Required<Omit<ProfileLayer, "label" | "base" | "mb_per_min">>;

// The order here is the order offered; the order picked is the preference.
const RESOLUTIONS: Option<Rules["resolutions"][number]>[] = [
  { value: "2160p", label: "4K" },
  { value: "1440p", label: "1440p" },
  { value: "1080p", label: "1080p" },
  { value: "720p", label: "720p" },
  { value: "480p", label: "480p" },
];
const HDRS: Option<Rules["hdr"][number]>[] = [
  { value: "hdr", label: "HDR" },
  { value: "dv+hdr", label: "Dolby Vision + HDR" },
  { value: "dv", label: "Dolby Vision" },
  { value: "sdr", label: "SDR" },
];
const CODECS: Option<Rules["codecs"][number]>[] = [
  { value: "x265", label: "x265" },
  { value: "x264", label: "x264" },
  { value: "av1", label: "AV1" },
];
const SOURCES: Option<Rules["sources"][number]>[] = (["remux", "bluray", "web", "hdtv", "dvd"] as const).map(
  (value) => ({ value, label: SOURCE[value] }),
);
const labelOf = <T extends string>(options: Option<T>[], value: T) =>
  options.find((o) => o.value === value)?.label ?? value;

const EMPTY: Rules = {
  resolutions: [],
  hdr: [],
  codecs: [],
  sources: [],
  audio: [],
  reject: [],
  min_seeders: 0,
  bitrate: {},
};
// What stands for "no limit": a profile's own window always has both ends, or its base fills one in.
const NO_CEILING = 1000;

const overlayOf = (v: QualityView): QualityOverlay => ({
  ...(v.default.source === "web" ? { profile: v.default.name } : {}),
  profiles: Object.fromEntries(v.profiles.filter((p) => p.source === "web").map((p) => [p.id, p.layer ?? {}])),
});

const favourite = <T extends string>(options: Option<T>[], [first, ...rest]: T[] = []) =>
  first && (rest.length ? msg.rank_first : msg.rank_only)({ name: labelOf(options, first) });
const summary = (r: ProfileLayer) =>
  [r.resolutions?.map((x) => labelOf(RESOLUTIONS, x)).join(" › "), favourite(HDRS, r.hdr), favourite(CODECS, r.codecs)]
    .filter(Boolean)
    .join(" · ");

// "Living room" is living-room, and living-room-2 where that is taken.
const idFor = (name: string, taken: string[]) => {
  const slug =
    name
      .normalize("NFKD")
      .toLowerCase()
      .replace(/\p{M}/gu, "")
      .replace(/[^a-z0-9]+/g, "-")
      .slice(0, 28)
      .replace(/^-|-$/g, "") || "profile";
  const free = (n: number): string => {
    const id = n === 1 ? slug : `${slug}-${n}`;
    return taken.includes(id) ? free(n + 1) : id;
  };
  return free(1);
};

// Click to append at the end of the preference order, click again to drop.
const Ranks = <T extends string>({
  label,
  hint,
  options,
  value,
  onChange,
}: {
  label: string;
  hint?: string;
  options: Option<T>[];
  value: T[];
  onChange: (next: T[]) => void;
}) => (
  <Field label={label} hint={hint}>
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const rank = value.indexOf(o.value);
        return (
          <Chip
            key={o.value}
            pressed={rank >= 0}
            onClick={() => onChange(rank >= 0 ? value.filter((x) => x !== o.value) : [...value, o.value])}
          >
            {rank >= 0 && <span className="text-background/60 tabular-nums">{rank + 1}</span>}
            {o.label}
          </Chip>
        );
      })}
    </div>
  </Field>
);

type Draft = Omit<Rules, "min_seeders" | "reject" | "bitrate"> & {
  // As typed: words between commas, and "" where there is no limit.
  reject: string;
  min_seeders: number | "";
  bitrate: Partial<Record<Rules["resolutions"][number], { min: number | ""; max: number | "" }>>;
};
const NO_WINDOW = { min: "", max: "" } as const;

const draftOf = (rules: ProfileLayer | undefined): Draft => {
  const r = { ...EMPTY, ...rules };
  return {
    ...r,
    reject: r.reject.join(", "),
    min_seeders: r.min_seeders || "",
    bitrate: Object.fromEntries(
      Object.entries(r.bitrate).map(([k, w]) => [
        k,
        { min: w?.min || "", max: w?.max === undefined || w.max >= NO_CEILING ? "" : w.max },
      ]),
    ),
  };
};
const windowOf = (d: Draft, r: Rules["resolutions"][number]) => {
  const w = d.bitrate[r] ?? NO_WINDOW;
  return { min: w.min || 0, max: w.max === "" ? NO_CEILING : w.max };
};
const layerOf = (d: Draft, label: string): ProfileLayer => ({
  label,
  resolutions: d.resolutions,
  hdr: d.hdr,
  codecs: d.codecs,
  sources: d.sources,
  audio: d.audio,
  reject: d.reject.split(",").flatMap((w) => w.trim() || []),
  min_seeders: d.min_seeders || 0,
  bitrate: Object.fromEntries(d.resolutions.map((r) => [r, windowOf(d, r)])),
});

const Editor = ({
  view,
  id,
  onClose,
  onSaved,
}: {
  view: QualityView;
  id?: string;
  onClose: () => void;
  onSaved: (v: QualityView) => void;
}) => {
  const existing = view.profiles.find((p) => p.id === id);
  const [name, setName] = useState(existing?.label ?? "");
  const [from, setFrom] = useState(view.default.name);
  const [draft, setDraft] = useState(() => draftOf(view.profiles.find((p) => p.id === (id ?? from))?.rules));
  const [busy, run] = useTask();
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const label = name.trim();
  const upsideDown = draft.resolutions.find((r) => {
    const { min, max } = windowOf(draft, r);
    return min >= max;
  });
  const bad = view.profiles.some((p) => p.id !== id && p.label === label)
    ? msg.name_exists({ name: label })
    : !draft.resolutions.length || !draft.hdr.length || !draft.codecs.length
      ? msg.profile_pick_one()
      : upsideDown && msg.profile_bitrate_wrong({ resolution: labelOf(RESOLUTIONS, upsideDown) });
  const save = () => {
    const base = overlayOf(view);
    const key =
      id ??
      idFor(
        label,
        view.profiles.map((p) => p.id),
      );
    return run(
      () => quality.set({ ...base, profiles: { ...base.profiles, [key]: layerOf(draft, label) } }),
      (v) => {
        onSaved(v);
        onClose();
      },
    );
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent closeLabel={msg.close()} className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{existing ? msg.edit_name({ name: existing.label }) : msg.new_profile()}</DialogTitle>
          <DialogDescription>{msg.profile_editor_hint()}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (label && !bad) void save();
          }}
        >
          <Field label={msg.name()} htmlFor="q-name">
            <Input id="q-name" value={name} autoFocus={!id} maxLength={60} onChange={(e) => setName(e.target.value)} />
          </Field>
          {!id && (
            <Field label={msg.profile_start_from()} htmlFor="q-from">
              <Select
                id="q-from"
                value={from}
                onChange={(e) => {
                  setFrom(e.target.value);
                  setDraft(draftOf(view.profiles.find((p) => p.id === e.target.value)?.rules));
                }}
              >
                {view.profiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <Ranks
            label={msg.resolutions()}
            options={RESOLUTIONS}
            value={draft.resolutions}
            onChange={(resolutions) => set({ resolutions })}
          />
          <Ranks label="HDR" options={HDRS} value={draft.hdr} onChange={(hdr) => set({ hdr })} />
          <Ranks label={msg.codecs()} options={CODECS} value={draft.codecs} onChange={(codecs) => set({ codecs })} />
          <Advanced>
            <Ranks
              label={msg.sources()}
              hint={msg.sources_hint()}
              options={SOURCES}
              value={draft.sources}
              onChange={(sources) => set({ sources })}
            />
            <Field label={msg.audio_wanted()} hint={msg.audio_wanted_hint()} htmlFor="q-audio">
              <LanguageInput id="q-audio" value={draft.audio} onChange={(audio) => set({ audio })} />
            </Field>
            <Field label={msg.reject_words()} hint={msg.reject_words_hint()} htmlFor="q-reject">
              <Input
                id="q-reject"
                value={draft.reject}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => set({ reject: e.target.value })}
              />
            </Field>
            <Field label={msg.min_seeders()} htmlFor="q-seeders" inline>
              <NumberInput
                id="q-seeders"
                value={draft.min_seeders}
                placeholder="0"
                onValue={(min_seeders) => set({ min_seeders })}
              />
            </Field>
            {draft.resolutions.length > 0 && (
              <fieldset>
                <legend className="text-body">{msg.bitrate_range()}</legend>
                <p className="mb-2 text-2xs text-muted-foreground">{msg.bitrate_range_hint()}</p>
                <div className="space-y-2">
                  {draft.resolutions.map((r) => {
                    const resolution = labelOf(RESOLUTIONS, r);
                    const w = draft.bitrate[r] ?? NO_WINDOW;
                    const end = (patch: Partial<typeof w>) =>
                      set({ bitrate: { ...draft.bitrate, [r]: { ...w, ...patch } } });
                    return (
                      <div key={r} className="flex items-center gap-2 text-meta text-muted-foreground">
                        <span className="flex-1">{resolution}</span>
                        <NumberInput
                          aria-label={msg.bitrate_from({ resolution })}
                          step="any"
                          value={w.min}
                          placeholder={msg.no_limit()}
                          onValue={(min) => end({ min })}
                        />
                        –
                        <NumberInput
                          aria-label={msg.bitrate_to({ resolution })}
                          step="any"
                          value={w.max}
                          placeholder={msg.no_limit()}
                          onValue={(max) => end({ max })}
                        />
                      </div>
                    );
                  })}
                </div>
              </fieldset>
            )}
          </Advanced>
          <DialogFooter className="items-center sm:justify-between">
            <span role="status" className="text-2xs text-destructive">
              {bad}
            </span>
            <Button type="submit" size="sm" disabled={!label || !!bad} loading={busy}>
              {msg.save()}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

const useProfiles = () => {
  const [view, setView] = useFetched(() => quality.get());
  const [busy, run] = useTask();
  const put = (overlay: QualityOverlay, done: string) =>
    run(
      () => quality.set(overlay),
      (v) => {
        setView(v);
        toast.success(done);
      },
    );
  return { view, setView, busy, put };
};

// Only while config.toml leaves the default unset.
const DefaultProfile = ({
  view,
  busy,
  put,
}: Pick<ReturnType<typeof useProfiles>, "busy" | "put"> & { view: QualityView }) => {
  const locked = view.default.source === "config";
  const nameOf = (id: string) => view.profiles.find((p) => p.id === id)?.label ?? id;
  return (
    <div className="flex items-center gap-2">
      <Select
        id="q-default"
        value={view.default.name}
        disabled={locked || busy}
        onChange={(e) =>
          void put(
            { ...overlayOf(view), profile: e.target.value },
            msg.new_downloads_use({ name: nameOf(e.target.value) }),
          )
        }
      >
        {view.profiles.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label}
          </option>
        ))}
      </Select>
      {locked && <Locked tip={msg.setting_locked_file()} label={msg.setting_locked_file()} />}
    </div>
  );
};

// The default alone, for setup.
export const ProfileChoice = () => {
  const { view, busy, put } = useProfiles();
  if (!view) return <Skeleton className="h-9" />;
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="flex items-center gap-1.5">
        <label htmlFor="q-default" className="text-body">
          {msg.quality()}
        </label>
        <Help label={msg.quality_profile()}>
          <p className="max-w-64">{msg.profile_make_own()}</p>
        </Help>
      </div>
      <DefaultProfile view={view} busy={busy} put={put} />
    </div>
  );
};

// The built-in profiles, any from config.toml, and those made here. Editing a
// built-in one saves a profile of the same id, which takes its place; taking
// that away brings the built-in one back.
const Profiles = ({ children }: { children: (view: QualityView) => ReactNode }) => {
  const { view, setView, busy, put } = useProfiles();
  const [editor, setEditor] = useState<{ id?: string }>();
  if (!view) return <Skeleton className="h-40" />;
  const remove = (id: string, done: string) => {
    const o = overlayOf(view);
    const { [id]: _, ...profiles } = o.profiles;
    return put({ ...o, profiles }, done);
  };
  return (
    <div className="space-y-4">
      <Field label={msg.default_profile_label()} hint={msg.default_profile_hint()} htmlFor="q-default">
        <DefaultProfile view={view} busy={busy} put={put} />
      </Field>
      <div className="flex items-center justify-between gap-3">
        <span className="text-body">{msg.profiles()}</span>
        <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setEditor({})}>
          {msg.add()}
        </Button>
      </div>
      {view.over.length > 0 && (
        <p className="text-meta text-muted-foreground">{msg.quality_over({ keys: view.over.join(", ") })}</p>
      )}
      <List>
        {view.profiles.map((p) => {
          const name = p.label;
          const changed = p.builtin && p.source === "web";
          return (
            <ListRow
              key={p.id}
              title={
                <>
                  {name}
                  {p.builtin && (
                    <span className="text-meta text-muted-foreground">
                      {" "}
                      {p.source === "builtin" ? msg.built_in() : msg.built_in_changed()}
                    </span>
                  )}
                </>
              }
              sub={p.rules && summary(p.rules)}
            >
              {p.source === "config" ? (
                <Locked tip={msg.setting_locked_file()} label={msg.setting_locked_file()} size="sm" />
              ) : (
                <>
                  {p.source === "web" && (
                    <ConfirmDialog
                      icon={changed ? <RotateCcw /> : <Trash2 />}
                      title={changed ? msg.reset_profile_q({ name }) : msg.remove_profile_q({ name })}
                      cancel={msg.cancel()}
                      confirm={changed ? msg.reset() : msg.remove()}
                      onConfirm={() => void remove(p.id, changed ? msg.profile_reset({ name }) : msg.removed({ name }))}
                    >
                      <IconButton
                        size="sm"
                        className="text-muted-foreground hover:text-destructive"
                        label={changed ? msg.reset_name({ name }) : msg.remove_name({ name })}
                        disabled={busy || (!changed && p.id === view.default.name)}
                      >
                        {changed ? <RotateCcw className="size-4" /> : <Trash2 className="size-4" />}
                      </IconButton>
                    </ConfirmDialog>
                  )}
                  <IconButton size="sm" label={msg.edit_name({ name })} onClick={() => setEditor({ id: p.id })}>
                    <Pencil className="size-4" />
                  </IconButton>
                </>
              )}
            </ListRow>
          );
        })}
      </List>
      {editor && <Editor view={view} id={editor.id} onClose={() => setEditor(undefined)} onSaved={setView} />}
      {children(view)}
    </div>
  );
};

const PIN = /^titles\.(tt\d+)\.quality$/;

// Titles that download by a profile of their own, whatever the default is.
const Pins = ({ profiles, fallback }: { profiles: QualityView["profiles"]; fallback: string }) => {
  const [adding, setAdding] = useState("");
  const { all, put } = useStore();
  const library = useLive((l) => l.library) ?? [];
  const [busy, run] = useTask();
  const pins = all.flatMap((s) => {
    const id = PIN.exec(s.key)?.[1];
    return id === undefined ? [] : [{ ...s, id }];
  });
  const nameOf = (id: string) => library.find((r) => r.imdbId === id)?.item?.title ?? id;
  const set = (id: string, profile: string | null) =>
    run(() => settings.set({ [`titles.${id}.quality`]: profile }), put);
  const free = library
    .flatMap((r) => (r.item && !pins.some((p) => p.id === r.imdbId) ? [{ id: r.imdbId, title: r.item.title }] : []))
    .toSorted((a, b) => a.title.localeCompare(b.title));
  return (
    <div className="space-y-4">
      <h3 className="text-body font-medium">{msg.pins_title()}</h3>
      {pins.length > 0 && (
        <List>
          {pins.map((p) => (
            <ListRow key={p.key} title={nameOf(p.id)}>
              <Select
                size="sm"
                className="w-40"
                aria-label={msg.pins_of({ title: nameOf(p.id) })}
                value={String(p.value)}
                disabled={p.locked || busy}
                onChange={(e) => void set(p.id, e.target.value)}
              >
                {profiles.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </Select>
              {p.locked ? (
                <Locked tip={lockedBy(p)} label={lockedBy(p)} size="sm" />
              ) : (
                <IconButton
                  size="sm"
                  className="text-muted-foreground hover:text-destructive"
                  label={msg.remove_name({ name: nameOf(p.id) })}
                  disabled={busy}
                  onClick={() => void set(p.id, null)}
                >
                  <Trash2 className="size-4" />
                </IconButton>
              )}
            </ListRow>
          ))}
        </List>
      )}
      {free.length > 0 && (
        <div className="flex items-center gap-2">
          <Select aria-label={msg.pins_add()} value={adding} onChange={(e) => setAdding(e.target.value)}>
            <option value="">{msg.pins_pick()}</option>
            {free.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </Select>
          <Button
            size="sm"
            variant="outline"
            icon={<Plus />}
            disabled={busy || !free.some((t) => t.id === adding)}
            onClick={() => void set(adding, fallback)}
          >
            {msg.add()}
          </Button>
        </div>
      )}
    </div>
  );
};

export const QualityTab = () => (
  <Profiles>
    {({ profiles, default: { name } }) => (
      <SettingsPage>
        <Pins profiles={profiles} fallback={name} />
      </SettingsPage>
    )}
  </Profiles>
);
