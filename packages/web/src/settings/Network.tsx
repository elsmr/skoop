import { desktop, shellServer } from "@/player/native";
import { m as msg } from "@/paraglide/messages";
import { useFetched } from "@/shared/hooks";
import { networkRisks } from "./cutoff";
import { Advanced, risksOf, Setting, SettingsForm, SettingsPage, useStore } from "./Setting";

const Network = () => {
  const { of } = useStore();
  const [server] = useFetched(shellServer);
  // The desktop app starts its own server with this variable, and nobody there set it.
  const byApp = desktop() !== undefined && server?.local === true && of("daemon.listen").source === "env";
  return (
    <SettingsForm ask={(patch) => risksOf(networkRisks(patch, of, new URL(location.origin)))}>
      <Setting
        k="daemon.listen"
        label={msg.network_listen()}
        hint={byApp ? msg.network_listen_app() : msg.network_listen_hint()}
        lock={byApp ? msg.network_listen_app() : undefined}
        mono
      />
      <Setting
        k="daemon.origins"
        label={msg.network_origins()}
        hint={msg.network_origins_hint()}
        as="lines"
        placeholder="https://skoop.example.com"
      />
      <Advanced>
        <Setting
          k="daemon.hook_url"
          label={msg.network_hook()}
          hint={msg.network_hook_hint()}
          placeholder="http://host.docker.internal:5700"
        />
        <Setting
          k="daemon.reconcile_min"
          label={msg.network_reconcile()}
          hint={msg.network_reconcile_hint()}
          as="number"
          unit={msg.unit_minutes()}
        />
        <Setting
          k="daemon.log_level"
          label={msg.network_log()}
          as="choice"
          options={[
            { value: "error", label: msg.network_log_error() },
            { value: "warn", label: msg.network_log_warn() },
            { value: "info", label: msg.network_log_info() },
            { value: "debug", label: msg.network_log_debug() },
          ]}
        />
      </Advanced>
    </SettingsForm>
  );
};

export const NetworkTab = () => (
  <SettingsPage>
    <Network />
  </SettingsPage>
);
