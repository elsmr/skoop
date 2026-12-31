import { m as msg } from "@/paraglide/messages";
import { LanguageInput } from "./LanguageTags";
import opensubtitles from "./logos/opensubtitles.png";
import subdl from "./logos/subdl.png";
import { type Service, ServicePicker, useWorking } from "./Services";
import { Advanced, Setting, SettingsForm, SettingsPage, texts } from "./Setting";

const IN_USE = "enrich.subtitles.providers";
const SITES: Service[] = [
  {
    id: "subdl",
    name: "SubDL",
    logo: subdl,
    site: "subdl.com",
    href: "https://subdl.com/panel/api",
    keys: ["enrich.subtitles.subdl.api_key"],
  },
  {
    id: "opensubtitles",
    name: "OpenSubtitles",
    logo: opensubtitles,
    site: "www.opensubtitles.com",
    href: "https://www.opensubtitles.com/en/consumers",
    keys: ["enrich.subtitles.opensubtitles.api_key"],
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
      </Advanced>
    </SettingsForm>
  </SettingsPage>
);
