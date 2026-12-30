import { m as msg } from "@/paraglide/messages";
import { type Service, ServicePicker } from "./Services";
import { Advanced, OrderSetting, ServiceKey, SettingsForm, SettingsPage } from "./Setting";

const TMDB = {
  id: "tmdb",
  name: "TMDB",
  about: msg.metadata_tmdb,
  href: "https://www.themoviedb.org/settings/api",
  keys: ["metadata.tmdb.api_key"],
};
const SITES: Service[] = [
  TMDB,
  {
    id: "omdb",
    name: "OMDb",
    about: msg.metadata_omdb,
    href: "https://www.omdbapi.com/apikey.aspx",
    keys: ["metadata.omdb.api_key"],
  },
  {
    id: "mdblist",
    name: "MDBList",
    about: msg.metadata_mdblist,
    href: "https://mdblist.com/preferences/",
    keys: ["metadata.mdblist.api_key"],
  },
];

export const TmdbKey = () => (
  <ServiceKey id={TMDB.id} name={TMDB.name} k="metadata.tmdb.api_key" about={TMDB.about()} href={TMDB.href} />
);

export const MetadataTab = () => (
  <SettingsPage lede={msg.metadata_lede()}>
    <ServicePicker label={msg.metadata_sites()} services={SITES} inUse="metadata.order" />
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
