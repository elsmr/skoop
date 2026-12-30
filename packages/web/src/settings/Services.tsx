import { Checkbox, Locked, toast } from "@skoop/ui";
import { type ReactNode, useId, useState } from "react";
import type { SettingView } from "@skoop/contract";
import { settings } from "@/api/settings";
import { m as msg } from "@/paraglide/messages";
import { Away, lockedBy, Setting, SettingsForm, texts, useStore } from "./Setting";

export type Service = {
  // As /api/health and the list of those in use call it.
  id: string;
  name: string;
  about: () => string;
  // Where its key comes from.
  href: string;
  refused?: () => string;
  // What it cannot do without.
  keys: string[];
  // Its fields, when they are more than one API key.
  fields?: ReactNode;
};

// The list is in the order they are asked: one that returns goes before those it comes before by default.
export const putBack = (list: string[], id: string, byDefault: string[]) => {
  const later = byDefault.slice(byDefault.indexOf(id) + 1);
  const at = list.findIndex((x) => later.includes(x));
  return list.toSpliced(at < 0 ? list.length : at, 0, id);
};

// A service is asked when it has its keys and is in the list saved under `inUse`.
const statesOf = (of: (key: string) => SettingView, services: Service[], inUse: string) => {
  const listed = texts(of(inUse).value);
  const complete = (s: Service) => s.keys.every((k) => of(k).set);
  return { listed, complete, working: services.filter((s) => complete(s) && listed.includes(s.id)) };
};
export const useWorking = (services: Service[], inUse: string) => statesOf(useStore().of, services, inUse).working;

// The services to ask, each with its fields in its card once it is picked. One left out keeps its key.
export const ServicePicker = ({ label, services, inUse }: { label: string; services: Service[]; inUse: string }) => {
  const { of, put } = useStore();
  const { listed, complete, working } = statesOf(of, services, inUse);
  // Open without its keys yet; those in use stay open when their key is removed.
  const [opened, setOpened] = useState(() => working.map((s) => s.id));
  // Ticked or unticked, until the server has it.
  const [saving, setSaving] = useState<Record<string, boolean>>({});
  const id = useId();
  const list = of(inUse);
  const tick = async (s: Service, use: boolean) => {
    setOpened((ids) => (use ? [...ids, s.id] : ids.filter((x) => x !== s.id)));
    // Without its keys a service is not asked, listed or not.
    if (use ? listed.includes(s.id) : !complete(s)) return;
    setSaving({ [s.id]: use });
    const next = use ? putBack(listed, s.id, texts(list.default)) : listed.filter((x) => x !== s.id);
    await settings.set({ [inUse]: next }).match(put, (f) => toast.error(f.message));
    setSaving({});
  };
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1.5 text-body">{label}</legend>
      {services.map((s) => {
        const on = saving[s.id] ?? (working.includes(s) || (opened.includes(s.id) && !complete(s)));
        const fixed = list.locked && (complete(s) || !listed.includes(s.id));
        return (
          <div key={s.id} className="space-y-4 rounded-lg bg-muted px-4 py-3">
            <div className="flex items-start justify-between gap-2">
              <Checkbox
                checked={on}
                disabled={fixed}
                onCheckedChange={(now) => Object.keys(saving).length === 0 && void tick(s, now === true)}
                aria-label={s.name}
                aria-describedby={`${id}-${s.id}`}
                className="min-w-0 flex-1 items-start [&>button]:mt-0.5"
              >
                <span className="min-w-0">
                  <span className="block text-body font-medium">{s.name}</span>
                  <span id={`${id}-${s.id}`} className="mt-0.5 block text-2xs text-muted-foreground">
                    {s.about()} {on && <Away href={s.href}>{msg.get_free_key()}</Away>}
                  </span>
                </span>
              </Checkbox>
              {fixed && <Locked tip={lockedBy(list)} label={lockedBy(list)} size="sm" />}
            </div>
            {/* A key that is not in use can still be removed. */}
            {(on || (fixed && complete(s))) && (
              // The form's heading repeats the card's name, which only a screen reader needs twice.
              <div className="pl-7 [&_h3]:sr-only">
                <SettingsForm
                  title={s.name}
                  service={{ id: s.id, name: s.name, refused: s.refused?.() }}
                  clears={s.keys}
                >
                  {s.fields ?? s.keys.map((k) => <Setting key={k} k={k} label={msg.api_key()} />)}
                </SettingsForm>
              </div>
            )}
          </div>
        );
      })}
    </fieldset>
  );
};
