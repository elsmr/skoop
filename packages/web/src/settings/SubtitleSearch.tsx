import { Checkbox } from "@skoop/ui";
import { useState } from "react";
import { settings } from "@/api/settings";
import { m as msg } from "@/paraglide/messages";
import { useTask } from "@/shared/hooks";
import { LanguageInput } from "./LanguageTags";
import { Advanced, Away, OrderSetting, Setting, SettingsForm, SettingsPage, texts, useStore } from "./Setting";

const SUBDL = "enrich.subtitles.subdl";
const OPENSUBTITLES = "enrich.subtitles.opensubtitles";
const IN_USE = "enrich.subtitles.providers";

// `keys` are what a site cannot do without.
type Site = { id: string; name: string; about: () => string; href: string; refused?: () => string; keys: string[] };
const SITES: Site[] = [
  {
    id: "subdl",
    name: "SubDL",
    about: msg.subs_subdl,
    href: "https://subdl.com/panel/api",
    keys: [`${SUBDL}.api_key`],
  },
  {
    id: "opensubtitles",
    name: "OpenSubtitles",
    about: msg.subs_opensubtitles,
    href: "https://www.opensubtitles.com/en/consumers",
    refused: msg.subs_opensubtitles_refused,
    keys: [`${OPENSUBTITLES}.api_key`, `${OPENSUBTITLES}.user`, `${OPENSUBTITLES}.pass`],
  },
];

const useSites = () => {
  const { of } = useStore();
  const inUse = texts(of(IN_USE).value);
  const complete = ({ keys }: Site) => keys.every((k) => of(k).set);
  return { inUse, complete, working: SITES.filter((s) => complete(s) && inUse.includes(s.id)) };
};
export const useSubtitlesWork = () => useSites().working.length > 0;

// The sites to ask, each with its fields once it is picked. One left out keeps its key for when it is picked again.
export const SubtitleSites = () => {
  const { of, put } = useStore();
  const { inUse, complete, working } = useSites();
  const [opened, setOpened] = useState<string[]>([]);
  const [busy, run] = useTask();
  const { locked } = of(IN_USE);
  const picked = SITES.filter((s) => working.includes(s) || opened.includes(s.id));
  const pick = (site: Site, use: boolean) => {
    const others = inUse.filter((id) => id !== site.id);
    setOpened((ids) => (use ? [...ids, site.id] : ids.filter((id) => id !== site.id)));
    // Without its key a site is not asked, listed or not.
    if (use ? !inUse.includes(site.id) : complete(site))
      void run(() => settings.set({ [IN_USE]: use ? [...others, site.id] : others }), put);
  };
  return (
    <div className="space-y-6">
      <fieldset className="space-y-2">
        <legend className="mb-1.5 text-body">{msg.subs_sites()}</legend>
        {SITES.map((s) => (
          <Checkbox
            key={s.id}
            checked={picked.includes(s)}
            disabled={busy || (locked && (complete(s) || !inUse.includes(s.id)))}
            onCheckedChange={(on) => pick(s, on === true)}
            className="items-start rounded-lg bg-muted px-4 py-3 transition-colors hover:bg-accent has-data-[state=checked]:bg-accent [&>button]:mt-0.5"
          >
            <span className="min-w-0">
              <span className="block text-body font-medium">{s.name}</span>
              <span className="mt-0.5 block text-2xs text-muted-foreground">{s.about()}</span>
            </span>
          </Checkbox>
        ))}
      </fieldset>
      {picked.map((s) => (
        <SettingsForm
          key={s.id}
          title={s.name}
          about={<Away href={s.href}>{msg.get_free_key()}</Away>}
          service={{ id: s.id, name: s.name, refused: s.refused?.() }}
          clears={s.keys}
        >
          <Setting k={`enrich.subtitles.${s.id}.api_key`} label={msg.api_key()} />
          {s.id === "opensubtitles" && (
            <div className="grid gap-4 sm:grid-cols-2 sm:gap-3">
              <Setting k={`${OPENSUBTITLES}.user`} label={msg.username()} />
              <Setting k={`${OPENSUBTITLES}.pass`} label={msg.password()} />
            </div>
          )}
        </SettingsForm>
      ))}
    </div>
  );
};

export const SubtitleSearchTab = () => (
  <SettingsPage lede={msg.subs_search_lede()}>
    <SubtitleSites />
    <SettingsForm title={msg.subs_fetch()}>
      <Setting
        k="enrich.subtitles.languages"
        label={msg.subtitle_languages()}
        hint={msg.subs_languages_hint()}
        as="own"
      >
        {({ id, value, set, locked }) => (
          <LanguageInput id={id} value={texts(value)} onChange={set} disabled={locked} />
        )}
      </Setting>
      <Advanced>
        <Setting k="enrich.subtitles.sdh" label={msg.subs_sdh()} hint={msg.subs_sdh_hint()} as="switch" />
        <Setting
          k="enrich.subtitle_timing.enabled"
          label={msg.subs_timing()}
          hint={msg.subs_timing_hint()}
          as="switch"
        />
        <Setting
          k="enrich.deadline_days"
          label={msg.subs_deadline()}
          hint={msg.subs_deadline_hint()}
          as="number"
          unit={msg.unit_days()}
        />
        <OrderSetting k={IN_USE} label={msg.subs_order()} all={{ subdl: "SubDL", opensubtitles: "OpenSubtitles" }} />
      </Advanced>
    </SettingsForm>
  </SettingsPage>
);
