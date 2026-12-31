import { m as msg } from "@/paraglide/messages";
import { type Service, ServicePicker, useWorking } from "./Services";
import { Advanced, OrderSetting, SettingsForm, SettingsPage } from "./Setting";

const IN_USE = "metadata.order";
const SITES: Service[] = [
  {
    id: "tmdb",
    name: "TMDB",
    href: "https://www.themoviedb.org/settings/api",
    keys: ["metadata.tmdb.api_key"],
  },
  {
    id: "omdb",
    name: "OMDb",
    href: "https://www.omdbapi.com/apikey.aspx",
    keys: ["metadata.omdb.api_key"],
  },
  {
    id: "mdblist",
    name: "MDBList",
    href: "https://mdblist.com/preferences/",
    keys: ["metadata.mdblist.api_key"],
  },
  { id: "tvmaze", name: "TVmaze", keys: [] },
  { id: "cinemeta", name: "Cinemeta", keys: [] },
];

export const TitleInfoSites = () => (
  <ServicePicker label={msg.metadata_sites()} heading={false} services={SITES} inUse={IN_USE} />
);
export const useTitleInfoWorks = () => useWorking(SITES, IN_USE).length > 0;

export const MetadataTab = () => (
  <SettingsPage lede={msg.metadata_lede()}>
    <TitleInfoSites />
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
