import { m as msg } from "@/paraglide/messages";
import { Advanced, OrderSetting, ServiceKey, SettingsForm, SettingsPage } from "./Setting";

export const TmdbKey = () => (
  <ServiceKey
    id="tmdb"
    name="TMDB"
    k="metadata.tmdb.api_key"
    about={msg.metadata_tmdb()}
    href="https://www.themoviedb.org/settings/api"
  />
);

export const MetadataTab = () => (
  <SettingsPage lede={msg.metadata_lede()}>
    <TmdbKey />
    <ServiceKey
      id="omdb"
      name="OMDb"
      k="metadata.omdb.api_key"
      about={msg.metadata_omdb()}
      href="https://www.omdbapi.com/apikey.aspx"
    />
    <ServiceKey
      id="mdblist"
      name="MDBList"
      k="metadata.mdblist.api_key"
      about={msg.metadata_mdblist()}
      href="https://mdblist.com/preferences/"
    />
    <SettingsForm>
      <Advanced>
        <OrderSetting
          k="metadata.order"
          label={msg.metadata_order()}
          hint={msg.metadata_order_hint()}
          all={{ tmdb: "TMDB", omdb: "OMDb", mdblist: "MDBList", tvmaze: "TVmaze", cinemeta: "Cinemeta" }}
        />
      </Advanced>
    </SettingsForm>
  </SettingsPage>
);
