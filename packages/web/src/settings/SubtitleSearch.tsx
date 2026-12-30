import { m as msg } from "@/paraglide/messages";
import { LanguageInput } from "./LanguageTags";
import { type Service, ServicePicker, useWorking } from "./Services";
import { Advanced, OrderSetting, Setting, SettingsForm, SettingsPage, texts } from "./Setting";

const IN_USE = "enrich.subtitles.providers";
const OPENSUBTITLES = "enrich.subtitles.opensubtitles";
const SITES: Service[] = [
  {
    id: "subdl",
    name: "SubDL",
    about: msg.subs_subdl,
    href: "https://subdl.com/panel/api",
    keys: ["enrich.subtitles.subdl.api_key"],
  },
  {
    id: "opensubtitles",
    name: "OpenSubtitles",
    about: msg.subs_opensubtitles,
    href: "https://www.opensubtitles.com/en/consumers",
    refused: msg.subs_opensubtitles_refused,
    keys: [`${OPENSUBTITLES}.api_key`, `${OPENSUBTITLES}.user`, `${OPENSUBTITLES}.pass`],
    fields: (
      <>
        <Setting k={`${OPENSUBTITLES}.api_key`} label={msg.api_key()} />
        <div className="grid gap-4 sm:grid-cols-2 sm:gap-3">
          <Setting k={`${OPENSUBTITLES}.user`} label={msg.username()} />
          <Setting k={`${OPENSUBTITLES}.pass`} label={msg.password()} />
        </div>
      </>
    ),
  },
];

export const SubtitleSites = () => <ServicePicker label={msg.subs_sites()} services={SITES} inUse={IN_USE} />;
export const useSubtitlesWork = () => useWorking(SITES, IN_USE).length > 0;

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
