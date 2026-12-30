import { m as msg } from "@/paraglide/messages";
import { Away, Setting, SettingsForm, SettingsPage } from "./Setting";

export const MediaServersTab = () => (
  <SettingsPage lede={msg.media_servers_lede()}>
    <SettingsForm
      title="Jellyfin"
      about={msg.media_jellyfin()}
      service={{ id: "jellyfin", name: "Jellyfin", refused: msg.media_jellyfin_refused() }}
      clears={["players.jellyfin.url", "players.jellyfin.api_key"]}
    >
      <Setting k="players.jellyfin.url" label={msg.media_server_address()} placeholder="http://192.168.1.7:8096" />
      <Setting k="players.jellyfin.api_key" label={msg.api_key()} />
    </SettingsForm>
    <SettingsForm
      title="Plex"
      about={
        <>
          {msg.media_plex()}{" "}
          <Away href="https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/">
            {msg.media_plex_how()}
          </Away>
        </>
      }
      service={{ id: "plex", name: "Plex", refused: msg.media_plex_refused() }}
      clears={["players.plex.url", "players.plex.token"]}
    >
      <Setting k="players.plex.url" label={msg.media_server_address()} placeholder="http://192.168.1.7:32400" />
      <Setting k="players.plex.token" label={msg.media_plex_token()} />
    </SettingsForm>
  </SettingsPage>
);
