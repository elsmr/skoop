import { Pencil, Plus, Trash2 } from "lucide-react";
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
  Segmented,
  Select,
  Skeleton,
} from "@skoop/ui";
import { useFetched, useTask } from "@/shared/hooks";
import { m as msg } from "@/paraglide/messages";
import type { ProfileLayer, QualityOverlay, QualityView } from "@skoop/contract";
import { quality, settings } from "@/api/settings";
import { useLive } from "@/api/status";
import { LanguageInput } from "./LanguageTags";
import { Advanced, lockedBy, Setting, SettingsForm, SettingsPage, texts, useStore } from "./Setting";

// Same vocabularies as [quality.profiles.*] in config.toml; the order here is the
// order offered, the order picked is the preference.
const RANKED = [
  { key: "resolutions", label: msg.resolutions, all: ["2160p", "1440p", "1080p", "720p", "480p"] },
  { key: "hdr", label: () => "HDR", all: ["dv+hdr", "hdr", "sdr", "dv"] },
  { key: "codecs", label: msg.codecs, all: ["x265", "x264", "av1"] },
  { key: "sources", label: msg.sources, all: ["remux", "bluray", "web", "hdtv", "dvd"] },
] as const;
type RankedKey = (typeof RANKED)[number]["key"];
const ID = /^[a-z0-9][a-z0-9_-]{0,31}$/;

const overlayOf = (v: QualityView): QualityOverlay => ({
  ...(v.default.source === "web" ? { profile: v.default.name } : {}),
  profiles: Object.fromEntries(v.profiles.filter((p) => p.source === "web").map((p) => [p.id, p.layer ?? {}])),
});

const summary = (l: ProfileLayer) =>
  [
    l.base && msg.on_base({ base: l.base }),
    ...RANKED.map(({ key }) => l[key]?.join(" › ")),
    l.min_seeders && msg.min_seeders_plus({ n: l.min_seeders }),
  ]
    .filter(Boolean)
    .join(" · ") || msg.as_its_base();

// Click to append at the end of the preference order, click again to drop.
// Unset (no chip picked) means "as the base profile".
const Ranked = ({
  label,
  all,
  value,
  onChange,
}: {
  label: string;
  all: readonly string[];
  value: string[] | undefined;
  onChange: (next: string[] | undefined) => void;
}) => (
  <Field label={label} hint={value ? msg.ranked_hint() : msg.as_the_base_profile()}>
    <Ranks label={label} all={all} value={value} onChange={onChange} />
  </Field>
);

const Ranks = ({
  label,
  all,
  value,
  disabled,
  onChange,
}: {
  label: string;
  all: readonly string[];
  value: string[] | undefined;
  disabled?: boolean;
  onChange: (next: string[] | undefined) => void;
}) => (
  <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
    {all.map((x) => {
      const rank = value?.indexOf(x) ?? -1;
      return (
        <Chip
          key={x}
          pressed={rank >= 0}
          disabled={disabled}
          onClick={() => {
            const next = rank >= 0 ? (value ?? []).filter((v) => v !== x) : [...(value ?? []), x];
            onChange(next.length ? next : undefined);
          }}
        >
          {rank >= 0 && <span className="tabular-nums text-background/60">{rank + 1}</span>}
          {x}
        </Chip>
      );
    })}
  </div>
);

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
  const existing = id ? view.profiles.find((p) => p.id === id)?.layer : undefined;
  const [name, setName] = useState(id ?? "");
  const [layer, setLayer] = useState<ProfileLayer>(existing ?? { base: view.default.name });
  const [busy, run] = useTask();
  const set = (patch: Partial<ProfileLayer>) => setLayer((l) => ({ ...l, ...patch }));
  const setRanked = (key: RankedKey, next: string[] | undefined) => setLayer((l) => ({ ...l, [key]: next }));
  const taken = !id && view.profiles.some((p) => p.id === name);
  const bad = !ID.test(name) ? msg.profile_bad_id() : taken ? msg.name_exists({ name }) : undefined;
  const save = () => {
    const base = overlayOf(view);
    // Unset fields are undefined and drop out on the wire; an emptied label would not.
    const trimmed = layer.label ? layer : { ...layer, label: undefined };
    return run(
      () => quality.set({ ...base, profiles: { ...base.profiles, [name]: trimmed } }),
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
          <DialogTitle>{id ? msg.edit_name({ name: id }) : msg.new_profile()}</DialogTitle>
          <DialogDescription>{msg.profile_editor_hint()}</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!bad) void save();
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <Field label={msg.id()} htmlFor="q-id">
              <Input
                id="q-id"
                value={name}
                readOnly={!!id}
                autoFocus={!id}
                placeholder="living-room"
                className="font-mono text-meta"
                onChange={(e) => setName(e.target.value.toLowerCase())}
              />
            </Field>
            <Field label={msg.label()} htmlFor="q-label">
              <Input
                id="q-label"
                value={layer.label ?? ""}
                placeholder={name || msg.shown_when_picking()}
                onChange={(e) => set({ label: e.target.value })}
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label={msg.base()} htmlFor="q-base">
              <Select id="q-base" value={layer.base ?? "uhd"} onChange={(e) => set({ base: e.target.value })}>
                {view.profiles
                  .filter((p) => p.id !== name)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
              </Select>
            </Field>
            <Field label={msg.min_seeders()} htmlFor="q-seeders">
              <Input
                id="q-seeders"
                type="number"
                min={0}
                value={layer.min_seeders ?? ""}
                placeholder={msg.as_base()}
                onChange={(e) => set({ min_seeders: e.target.value === "" ? undefined : Number(e.target.value) })}
              />
            </Field>
          </div>
          {RANKED.map((r) => (
            <Ranked
              key={r.key}
              label={r.label()}
              all={r.all}
              value={layer[r.key]}
              onChange={(n) => setRanked(r.key, n)}
            />
          ))}
          <DialogFooter className="items-center sm:justify-between">
            <span className="text-2xs text-muted-foreground">{name && bad}</span>
            <Button type="submit" size="sm" disabled={!!bad} loading={busy}>
              {msg.save()}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

// Web profiles sit next to the builtins and any from config.toml; only the
// web ones are editable here, and the default only while config.toml leaves it unset.
const Profiles = ({ children }: { children: (view: QualityView) => ReactNode }) => {
  const [view, setView] = useFetched(() => quality.get());
  const [editor, setEditor] = useState<{ id?: string }>();
  const [busy, run] = useTask();
  if (!view) return <Skeleton className="h-40" />;
  const locked = view.default.source === "config";
  const put = (overlay: QualityOverlay, done: string) =>
    run(
      () => quality.set(overlay),
      (v) => {
        setView(v);
        toast.success(done);
      },
    );
  const setDefault = (name: string) => put({ ...overlayOf(view), profile: name }, msg.new_downloads_use({ name }));
  const remove = (id: string) => {
    const o = overlayOf(view);
    const { [id]: _, ...profiles } = o.profiles;
    return put({ ...o, profiles }, msg.removed({ name: id }));
  };
  return (
    <div className="space-y-4">
      <Field label={msg.default_profile_label()} hint={msg.default_profile_hint()} htmlFor="q-default">
        <div className="flex items-center gap-2">
          <Select
            id="q-default"
            value={view.default.name}
            disabled={locked || busy}
            onChange={(e) => void setDefault(e.target.value)}
          >
            {view.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </Select>
          {locked && <Locked tip={msg.set_in_config_toml()} label={msg.set_in_config_toml_short()} />}
        </div>
      </Field>
      <div className="flex items-center justify-between gap-3">
        <span className="text-body">{msg.profiles()}</span>
        <Button size="sm" variant="outline" icon={<Plus />} onClick={() => setEditor({})}>
          {msg.add()}
        </Button>
      </div>
      <List>
        {view.profiles.map((p) => (
          <ListRow
            key={p.id}
            title={
              <>
                {p.label} <span className="font-mono text-meta text-muted-foreground">{p.id}</span>
              </>
            }
            sub={p.source === "builtin" ? msg.built_in() : p.layer ? summary(p.layer) : undefined}
          >
            {p.source === "web" ? (
              <>
                <IconButton size="sm" label={msg.edit_name({ name: p.id })} onClick={() => setEditor({ id: p.id })}>
                  <Pencil className="size-4" />
                </IconButton>
                <ConfirmDialog
                  icon={<Trash2 />}
                  title={msg.remove_profile_q({ name: p.id })}
                  cancel={msg.cancel()}
                  confirm={msg.remove()}
                  onConfirm={() => void remove(p.id)}
                >
                  <IconButton
                    size="sm"
                    className="text-muted-foreground hover:text-destructive"
                    label={msg.remove_name({ name: p.id })}
                    disabled={busy || p.id === view.default.name}
                  >
                    <Trash2 className="size-4" />
                  </IconButton>
                </ConfirmDialog>
              </>
            ) : (
              p.source === "config" && (
                <Locked tip={msg.set_in_config_toml()} label={msg.set_in_config_toml_short()} size="sm" />
              )
            )}
          </ListRow>
        ))}
      </List>
      {editor && <Editor view={view} id={editor.id} onClose={() => setEditor(undefined)} onSaved={setView} />}
      {children(view)}
    </div>
  );
};

const SCOPES = [
  { value: "quality", label: msg.tweaks_all },
  { value: "quality.movie", label: msg.movies },
  { value: "quality.episode", label: msg.title_episodes },
] as const;

// [quality], [quality.movie] and [quality.episode]: over every profile. Their
// `label` and `base` are not here, since those mean something in a profile only.
const Tweaks = () => {
  const [scope, setScope] = useState<(typeof SCOPES)[number]["value"]>("quality");
  return (
    <SettingsForm>
      <Advanced>
        <p className="text-meta text-muted-foreground">{msg.tweaks_intro()}</p>
        <Segmented
          label={msg.tweaks_for()}
          value={scope}
          options={SCOPES.map(({ value, label }) => ({ value, label: label() }))}
          onChange={setScope}
        />
        {RANKED.map((r) => (
          <Setting key={r.key} k={`${scope}.${r.key}`} label={r.label()} as="own">
            {({ value, set, locked }) => (
              <>
                <Ranks
                  label={r.label()}
                  all={r.all}
                  value={texts(value).length ? texts(value) : undefined}
                  disabled={locked}
                  onChange={(next) => set(next ?? "")}
                />
                <p className="mt-1 text-2xs text-muted-foreground">
                  {texts(value).length ? msg.ranked_hint() : msg.tweaks_unset()}
                </p>
              </>
            )}
          </Setting>
        ))}
        <Setting k={`${scope}.audio`} label={msg.audio_wanted()} hint={msg.audio_wanted_hint()} as="own">
          {({ id, value, set, locked }) => (
            <LanguageInput
              id={id}
              value={texts(value)}
              onChange={(next) => set(next.length ? next : "")}
              disabled={locked}
            />
          )}
        </Setting>
        <Setting
          k={`${scope}.reject`}
          label={msg.reject_words()}
          hint={msg.reject_words_hint()}
          as="lines"
          placeholder={msg.as_the_profile()}
        />
        <Setting k={`${scope}.min_seeders`} label={msg.min_seeders()} as="number" placeholder={msg.as_the_profile()} />
        <fieldset>
          <legend className="mb-1.5 text-body">{msg.bitrate_range()}</legend>
          <div className="space-y-2">
            {RANKED[0].all.map((resolution) => (
              <div key={resolution} className="grid gap-2 sm:grid-cols-2">
                <Setting
                  k={`${scope}.bitrate.${resolution}.min`}
                  label={msg.bitrate_from({ resolution })}
                  as="number"
                  step="any"
                />
                <Setting
                  k={`${scope}.bitrate.${resolution}.max`}
                  label={msg.bitrate_to({ resolution })}
                  as="number"
                  step="any"
                />
              </div>
            ))}
          </div>
        </fieldset>
      </Advanced>
    </SettingsForm>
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
        <Tweaks />
        <Pins profiles={profiles} fallback={name} />
      </SettingsPage>
    )}
  </Profiles>
);
