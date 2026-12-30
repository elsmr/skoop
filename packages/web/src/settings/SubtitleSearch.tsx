import { m as msg } from "@/paraglide/messages";
import { LanguageInput } from "./LanguageTags";
import { Advanced, Away, OrderSetting, ServiceKey, Setting, SettingsForm, SettingsPage, texts } from "./Setting";

export const SubdlKey = () => (
  <ServiceKey
    id="subdl"
    name="SubDL"
    k="enrich.subtitles.subdl.api_key"
    about={msg.subs_subdl()}
    href="https://subdl.com/panel/api"
  />
);

const OPENSUBTITLES = "enrich.subtitles.opensubtitles";

export const SubtitleSearchTab = () => (
  <SettingsPage lede={msg.subs_search_lede()}>
    <SubdlKey />
    <SettingsForm
      title="OpenSubtitles"
      about={
        <>
          {msg.subs_opensubtitles()} <Away href="https://www.opensubtitles.com/en/consumers">{msg.get_free_key()}</Away>
        </>
      }
      service={{ id: "opensubtitles", name: "OpenSubtitles", refused: msg.subs_opensubtitles_refused() }}
      clears={[`${OPENSUBTITLES}.api_key`, `${OPENSUBTITLES}.user`, `${OPENSUBTITLES}.pass`]}
    >
      <Setting k={`${OPENSUBTITLES}.api_key`} label={msg.api_key()} />
      <div className="grid gap-4 sm:grid-cols-2 sm:gap-3">
        <Setting k={`${OPENSUBTITLES}.user`} label={msg.username()} />
        <Setting k={`${OPENSUBTITLES}.pass`} label={msg.password()} />
      </div>
    </SettingsForm>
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
        <OrderSetting
          k="enrich.subtitles.providers"
          label={msg.subs_order()}
          all={{ subdl: "SubDL", opensubtitles: "OpenSubtitles" }}
        />
      </Advanced>
    </SettingsForm>
  </SettingsPage>
);
