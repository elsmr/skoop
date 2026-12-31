import { m as msg } from "@/paraglide/messages";
import cinemeta from "./logos/cinemeta.png";
import mdblist from "./logos/mdblist.png";
import omdb from "./logos/omdb.png";
import tmdb from "./logos/tmdb.png";
import tvmaze from "./logos/tvmaze.png";
import { type Service, ServicePicker, useWorking } from "./Services";
import { SettingsPage } from "./Setting";

const IN_USE = "metadata.order";
const SITES: Service[] = [
  {
    id: "tmdb",
    name: "TMDB",
    logo: tmdb,
    site: "www.themoviedb.org",
    href: "https://www.themoviedb.org/settings/api",
    keys: ["metadata.tmdb.api_key"],
  },
  {
    id: "omdb",
    name: "OMDb",
    logo: omdb,
    site: "www.omdbapi.com",
    href: "https://www.omdbapi.com/apikey.aspx",
    keys: ["metadata.omdb.api_key"],
  },
  {
    id: "mdblist",
    name: "MDBList",
    logo: mdblist,
    site: "mdblist.com",
    href: "https://mdblist.com/preferences/",
    keys: ["metadata.mdblist.api_key"],
  },
  { id: "tvmaze", name: "TVmaze", logo: tvmaze, site: "www.tvmaze.com", keys: [] },
  // Stremio's, without a site of its own.
  { id: "cinemeta", name: "Cinemeta", logo: cinemeta, site: "www.strem.io", keys: [] },
];

export const TitleInfoSites = () => (
  <ServicePicker label={msg.metadata_sites()} heading={false} services={SITES} inUse={IN_USE} />
);
export const useTitleInfoWorks = () => useWorking(SITES, IN_USE).length > 0;

export const MetadataTab = () => (
  <SettingsPage lede={msg.metadata_lede()}>
    <TitleInfoSites />
  </SettingsPage>
);
