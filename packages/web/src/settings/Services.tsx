import { Button, Checkbox, Locked, Sortable, SortableGrip, SortableItem, toast } from "@skoop/ui";
import { useState } from "react";
import type { SettingView } from "@skoop/contract";
import { settings } from "@/api/settings";
import { m as msg } from "@/paraglide/messages";
import { Help } from "@/shared/Help";
import { Away, lockedBy, Setting, SettingsForm, texts, useStore } from "./Setting";

export type Service = {
  // As /api/health and the list of those in use call it.
  id: string;
  name: string;
  logo: string;
  site: string;
  // Where its key comes from.
  href?: string;
  // What it cannot do without; none for one that is built in.
  keys: string[];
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

// Every service in one list: those left out are where they would return.
export const inOrder = (listed: string[], services: Service[], byDefault: string[]) =>
  services
    .map((s) => s.id)
    .filter((id) => !listed.includes(id))
    .reduce(
      (list, id) => putBack(list, id, byDefault),
      listed.filter((id) => services.some((s) => s.id === id)),
    );

// A choice as a card, a radio's or a checkbox's, outlined in red once it is picked. As on the desktop app's
// first page (packages/desktop/ui/index.html).
export const CHOICE =
  "rounded-xl border transition-colors has-data-[state=checked]:border-primary/70 has-data-[state=checked]:bg-primary/6";

const About = ({ of: s }: { of: Service }) => (
  <Help label={msg.about_site({ name: s.name })} links>
    <div className="flex items-center gap-3 py-1">
      <img src={s.logo} alt="" className="size-10 rounded-md" />
      <div>
        <p className="text-body font-medium">{s.name}</p>
        <p className="text-muted-foreground">
          <Away href={`https://${s.site}`}>{s.site.replace(/^www\./, "")}</Away>
        </p>
      </div>
    </div>
    {s.href && (
      <Button asChild size="sm" variant="secondary" className="my-1 w-full">
        <a href={s.href} target="_blank" rel="noreferrer">
          {msg.get_free_key()}
        </a>
      </Button>
    )}
  </Help>
);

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
  const list = of(inUse);
  // Put in another order, until the server has it.
  const [moved, setMoved] = useState<string[]>();
  const busy = moved !== undefined || Object.keys(saving).length > 0;
  const move = async (next: string[]) => {
    setMoved(next);
    await settings.set({ [inUse]: next.filter((x) => listed.includes(x)) }).match(put, (f) => toast.error(f.message));
    setMoved((now) => (now === next ? undefined : now));
  };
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
      <Sortable
        label={label}
        values={moved ?? inOrder(listed, services, texts(list.default))}
        onValuesChange={(next) => void move(next)}
        announce={(x, position, count) =>
          msg.rating_position({ name: services.find((s) => s.id === x)?.name ?? x, position, count })
        }
        className="gap-2"
      >
        {(x) => {
          const s = services.find((it) => it.id === x);
          if (!s) return null;
          const on = saving[s.id] ?? (working.includes(s) || (opened.includes(s.id) && !complete(s)));
          const fixed = list.locked && (complete(s) || !listed.includes(s.id));
          return (
            <SortableItem value={s.id} grip={false} className="block rounded-xl bg-background p-0">
              <div className={CHOICE}>
                <div className="relative flex items-center gap-2 pr-2">
                  {/* The whole row ticks it, but for what is above the label. */}
                  <Checkbox
                    checked={on}
                    disabled={fixed}
                    onCheckedChange={(now) => !busy && void tick(s, now === true)}
                    aria-label={s.name}
                    className="py-3.5 pl-4 font-medium before:absolute before:inset-0"
                  >
                    {s.name}
                  </Checkbox>
                  <span className="relative mr-auto flex">
                    <About of={s} />
                  </span>
                  {fixed && (
                    <span className="relative">
                      <Locked tip={lockedBy(list)} label={lockedBy(list)} size="sm" />
                    </span>
                  )}
                  {!list.locked && working.length > 1 && working.includes(s) && (
                    <SortableGrip label={msg.move_site({ name: s.name })} className="relative" />
                  )}
                </div>
                {/* A key that is not in use can still be removed. */}
                {s.keys.length > 0 && (on || (fixed && complete(s))) && (
                  <div className="px-4 pb-4 sm:pl-11">
                    <SettingsForm title={s.name} heading={false} service={{ id: s.id, name: s.name }} clears={s.keys}>
                      {s.keys.map((k) => (
                        <Setting key={k} k={k} label={msg.api_key()} />
                      ))}
                    </SettingsForm>
                  </div>
                )}
              </div>
            </SortableItem>
          );
        }}
      </Sortable>
    </fieldset>
  );
};
