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

// A choice as a card, a radio's or a checkbox's, outlined in red once it is picked. As on the desktop app's
// first page (packages/desktop/ui/index.html).
export const CHOICE =
  "rounded-xl border transition-colors has-data-[state=checked]:border-primary/70 has-data-[state=checked]:bg-primary/6";

// The services to ask, each with its fields in its card once it is picked. One left out keeps its key.
export const ServicePicker = ({
  label,
  heading = true,
  services,
  inUse,
}: {
  label: string;
  // Off where the page's title says it already.
  heading?: boolean;
  services: Service[];
  inUse: string;
}) => {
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
      <legend className={heading ? "mb-1.5 text-body" : "sr-only"}>{label}</legend>
      {services.map((s) => {
        const on = saving[s.id] ?? (working.includes(s) || (opened.includes(s.id) && !complete(s)));
        const fixed = list.locked && (complete(s) || !listed.includes(s.id));
        return (
          <div key={s.id} className={CHOICE}>
            <div className="flex items-start">
              <Checkbox
                checked={on}
                disabled={fixed}
                onCheckedChange={(now) => Object.keys(saving).length === 0 && void tick(s, now === true)}
                aria-label={s.name}
                aria-describedby={`${id}-${s.id}`}
                className="min-w-0 flex-1 items-start px-4 py-3.5 [&>button]:mt-0.5"
              >
                <span className="min-w-0">
                  <span className="block text-body font-medium">{s.name}</span>
                  <span id={`${id}-${s.id}`} className="mt-0.5 block text-2xs text-muted-foreground">
                    {s.about()} {on && <Away href={s.href}>{msg.get_free_key()}</Away>}
                  </span>
                </span>
              </Checkbox>
              {fixed && (
                <span className="py-2 pr-2">
                  <Locked tip={lockedBy(list)} label={lockedBy(list)} size="sm" />
                </span>
              )}
            </div>
            {/* A key that is not in use can still be removed. */}
            {(on || (fixed && complete(s))) && (
              <div className="px-4 pb-4 sm:pl-11">
                <SettingsForm
                  title={s.name}
                  heading={false}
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
