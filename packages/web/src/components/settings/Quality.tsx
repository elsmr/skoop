import { Loader2, Lock, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, type ProfileLayer, type QualityOverlay, type QualityView } from "@/api";
import { Tip } from "@/components/Shortcuts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { m as msg } from "@/paraglide/messages";
import { Field, Row, selectClass } from "./Settings";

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
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {all.map((x) => {
        const rank = value?.indexOf(x) ?? -1;
        return (
          <button
            key={x}
            type="button"
            aria-pressed={rank >= 0}
            onClick={() => {
              const next = rank >= 0 ? (value ?? []).filter((v) => v !== x) : [...(value ?? []), x];
              onChange(next.length ? next : undefined);
            }}
            className={cn(
              "rounded-full border px-2.5 py-0.5 font-mono text-xs transition-colors",
              rank >= 0
                ? "border-primary bg-primary/15 text-foreground"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            {rank >= 0 && <span className="mr-1 text-primary">{rank + 1}</span>}
            {x}
          </button>
        );
      })}
    </div>
  </Field>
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
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<ProfileLayer>) => setLayer((l) => ({ ...l, ...patch }));
  const setRanked = (key: RankedKey, next: string[] | undefined) => setLayer((l) => ({ ...l, [key]: next }));
  const taken = !id && view.profiles.some((p) => p.id === name);
  const bad = !ID.test(name) ? msg.profile_bad_id() : taken ? msg.name_exists({ name }) : undefined;
  const save = async () => {
    setBusy(true);
    const base = overlayOf(view);
    // Unset fields are undefined and drop out on the wire; an emptied label would not.
    const trimmed = layer.label ? layer : { ...layer, label: undefined };
    const r = await api.quality.set({ ...base, profiles: { ...base.profiles, [name]: trimmed } });
    setBusy(false);
    if (!r.ok) return toast.error(r.error.message);
    onSaved(r.data);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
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
                className="font-mono text-xs"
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
              <select
                id="q-base"
                value={layer.base ?? "uhd"}
                onChange={(e) => set({ base: e.target.value })}
                className={selectClass}
              >
                {view.profiles
                  .filter((p) => p.id !== name)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
              </select>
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
            <span className="text-xs text-muted-foreground">{name && bad}</span>
            <Button type="submit" size="sm" disabled={!!bad || busy}>
              {busy && <Loader2 className="size-4 animate-spin" />} {msg.save()}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

// Web profiles sit next to the builtins and any from config.toml; only the
// web ones are editable here, and the default only while config.toml leaves it unset.
export const QualitySection = () => {
  const [view, setView] = useState<QualityView>();
  const [editor, setEditor] = useState<{ id?: string }>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    void api.quality.get().then((r) => (r.ok ? setView(r.data) : toast.error(r.error.message)));
  }, []);
  if (!view) return <div className="shimmer h-40 rounded-lg" />;
  const locked = view.default.source === "config";
  const put = async (overlay: QualityOverlay, done: string) => {
    setBusy(true);
    const r = await api.quality.set(overlay);
    setBusy(false);
    if (!r.ok) return toast.error(r.error.message);
    setView(r.data);
    toast.success(done);
  };
  const setDefault = (name: string) => put({ ...overlayOf(view), profile: name }, msg.new_downloads_use({ name }));
  const remove = (id: string) => {
    if (!confirm(msg.remove_profile_q({ name: id }))) return;
    const o = overlayOf(view);
    const { [id]: _, ...profiles } = o.profiles;
    return put({ ...o, profiles }, msg.removed({ name: id }));
  };
  return (
    <div className="space-y-4">
      <Field label={msg.default_profile_label()} hint={msg.default_profile_hint()} htmlFor="q-default">
        <div className="flex items-center gap-2">
          <select
            id="q-default"
            value={view.default.name}
            disabled={locked || busy}
            onChange={(e) => void setDefault(e.target.value)}
            className={selectClass}
          >
            {view.profiles.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
          {locked && (
            <Tip label={msg.set_in_config_toml()}>
              <span className="flex size-9 shrink-0 items-center justify-center text-muted-foreground" tabIndex={0}>
                <Lock aria-label={msg.set_in_config_toml_short()} className="size-4" />
              </span>
            </Tip>
          )}
        </div>
      </Field>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm">{msg.profiles()}</span>
        <Button size="sm" variant="outline" onClick={() => setEditor({})}>
          <Plus className="size-4" /> {msg.add()}
        </Button>
      </div>
      <ul className="divide-y rounded-lg border">
        {view.profiles.map((p) => (
          <Row
            key={p.id}
            title={
              <>
                {p.label} <span className="font-mono text-xs text-muted-foreground">{p.id}</span>
              </>
            }
            sub={p.source === "builtin" ? msg.built_in() : p.layer ? summary(p.layer) : undefined}
          >
            {p.source === "web" ? (
              <>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-8"
                  aria-label={msg.edit_name({ name: p.id })}
                  onClick={() => setEditor({ id: p.id })}
                >
                  <Pencil className="size-4" />
                </Button>
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-8 text-muted-foreground hover:text-destructive"
                  aria-label={msg.remove_name({ name: p.id })}
                  disabled={busy || p.id === view.default.name}
                  onClick={() => void remove(p.id)}
                >
                  <Trash2 className="size-4" />
                </Button>
              </>
            ) : (
              p.source === "config" && (
                <Tip label={msg.set_in_config_toml()}>
                  <span className="flex size-8 items-center justify-center text-muted-foreground" tabIndex={0}>
                    <Lock aria-label={msg.set_in_config_toml_short()} className="size-4" />
                  </span>
                </Tip>
              )
            )}
          </Row>
        ))}
      </ul>
      {editor && <Editor view={view} id={editor.id} onClose={() => setEditor(undefined)} onSaved={setView} />}
    </div>
  );
};
