import { useState } from "react";
import { toast, Button, Field, Locked, Select, Skeleton, Input } from "@skoop/ui";
import { useFetched, useTask } from "@/shared/hooks";
import { m as msg } from "@/paraglide/messages";
import { PathInput } from "./PathInput";
import { Advanced, Setting, SettingsForm, SettingsPage } from "./Setting";
import type { ClientsView } from "@skoop/contract";
import { clients } from "@/api/settings";

type External = NonNullable<ClientsView["external"]>;
type Kind = External["kind"] | "builtin";
const PORT: Record<External["kind"], string> = {
  transmission: "http://127.0.0.1:9091",
  qbittorrent: "http://127.0.0.1:8080",
};
const KINDS: Kind[] = ["builtin", "transmission", "qbittorrent"];
const empty = (kind: External["kind"]): External => ({ kind, url: "" });

// Saving an external client tests it first; the daemon refuses one that does
// not answer, since it would take every download from then on.
const Client = () => {
  const [view, setView] = useFetched(() => clients.get());
  // Undefined until the user edits; then their client, or none for the built-in engine.
  const [edit, setEdit] = useState<{ external: External | undefined }>();
  const [busy, run] = useTask();
  if (!view) return <Skeleton className="h-40" />;
  const draft = edit ? edit.external : view.external;
  const setDraft = (external: External | undefined) => setEdit({ external });
  const locked = view.source === "config";
  const kind: Kind = draft?.kind ?? "builtin";
  const dirty = JSON.stringify(draft) !== JSON.stringify(view.external);
  const valid = draft === undefined || /^https?:\/\/\S+$/.test(draft.url.trim());
  const set = (patch: Partial<External>) => setDraft(draft ? { ...draft, ...patch } : draft);
  // Empty optionals are dropped so the saved shape matches config.toml's.
  const trim = ({ url, user, pass, download_dir, ...rest }: External): External => ({
    ...rest,
    url,
    ...(user ? { user } : {}),
    ...(pass ? { pass } : {}),
    ...(download_dir ? { download_dir } : {}),
  });
  const save = () =>
    run(
      () => (draft ? clients.set(trim(draft)) : clients.clear()),
      (v) => {
        setView(v);
        setEdit(undefined);
        toast.success(msg.client_takes_new_downloads({ client: draft ? draft.kind : msg.skoop() }));
      },
    );
  return (
    <div className="space-y-4">
      <Field label={msg.client()} hint={draft ? undefined : msg.skoop_client_hint()} htmlFor="dl-kind">
        <div className="flex items-center gap-2">
          <Select
            id="dl-kind"
            value={kind}
            disabled={locked}
            onChange={(e) => {
              const k = KINDS.find((x) => x === e.target.value) ?? "builtin";
              setDraft(k === "builtin" ? undefined : view.external?.kind === k ? view.external : empty(k));
            }}
          >
            <option value="builtin">{msg.skoop()}</option>
            <option value="transmission">Transmission</option>
            <option value="qbittorrent">qBittorrent</option>
          </Select>
          {locked && <Locked tip={msg.set_in_config_toml()} label={msg.set_in_config_toml_short()} />}
        </div>
      </Field>
      {draft && (
        <>
          <Field label={msg.url()} hint={msg.client_url_hint()} htmlFor="dl-url">
            <Input
              id="dl-url"
              value={draft.url}
              readOnly={locked}
              placeholder={PORT[draft.kind]}
              onChange={(e) => set({ url: e.target.value })}
              className="font-mono text-meta"
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={msg.user()} htmlFor="dl-user">
              <Input
                id="dl-user"
                value={draft.user ?? ""}
                readOnly={locked}
                autoComplete="off"
                onChange={(e) => set({ user: e.target.value })}
              />
            </Field>
            <Field label={msg.password()} htmlFor="dl-pass">
              <Input
                id="dl-pass"
                type="password"
                value={draft.pass ?? ""}
                readOnly={locked}
                autoComplete="new-password"
                placeholder={view.external?.pass_saved ? msg.setting_secret_saved() : undefined}
                onChange={(e) => set({ pass: e.target.value })}
              />
            </Field>
          </div>
          <Field label={msg.download_folder()} hint={msg.download_folder_hint()}>
            <PathInput
              label={msg.download_folder().toLowerCase()}
              value={draft.download_dir ?? ""}
              readOnly={locked}
              placeholder="/downloads"
              onChange={(next) => set({ download_dir: next })}
            />
          </Field>
        </>
      )}
      {!locked && dirty && (
        <div className="flex justify-end">
          <Button size="sm" disabled={!valid} loading={busy} onClick={() => void save()}>
            {draft ? msg.test_and_save() : msg.save()}
          </Button>
        </div>
      )}
    </div>
  );
};

const OwnClient = () => (
  <SettingsForm title={msg.engine_title()} about={msg.engine_about()}>
    <Setting k="clients.builtin.download_dir" label={msg.download_folder()} hint={msg.engine_folder_hint()} as="path" />
    <Setting
      k="clients.builtin.download_kbs"
      label={msg.engine_down()}
      as="number"
      unit={msg.unit_kbs()}
      placeholder={msg.no_limit()}
    />
    <Setting
      k="clients.builtin.upload_kbs"
      label={msg.engine_up()}
      as="number"
      unit={msg.unit_kbs()}
      placeholder={msg.no_limit()}
    />
    <Advanced>
      <Setting
        k="clients.builtin.per_drive"
        label={msg.engine_per_drive()}
        hint={msg.engine_per_drive_hint()}
        as="switch"
      />
      <Setting
        k="clients.builtin.listen_port"
        label={msg.engine_port()}
        hint={msg.engine_port_hint()}
        as="number"
        placeholder={msg.engine_port_auto()}
      />
      <Setting
        k="clients.builtin.trackers"
        label={msg.engine_trackers()}
        hint={msg.engine_trackers_hint()}
        wrong={msg.engine_trackers_wrong()}
        as="lines"
        placeholder="udp://tracker.example:1337/announce"
      />
    </Advanced>
  </SettingsForm>
);

const AfterDownload = () => (
  <SettingsForm
    title={msg.after_download()}
    ask={(patch) =>
      patch["handoff.strategy"] === "move"
        ? { title: msg.handoff_move_q(), description: msg.handoff_move_warning(), confirm: msg.handoff_move_confirm() }
        : undefined
    }
  >
    <Setting
      k="handoff.strategy"
      label={msg.handoff_title()}
      hint={msg.handoff_hint()}
      as="choice"
      options={[
        { value: "hardlink", label: msg.handoff_hardlink() },
        { value: "copy", label: msg.handoff_copy() },
        { value: "move", label: msg.handoff_move() },
      ]}
    />
    <Setting
      k="handoff.seed_ratio"
      label={msg.seed_ratio()}
      hint={msg.seed_ratio_hint()}
      as="number"
      step="any"
      unit={msg.unit_times()}
    />
    <Setting
      k="disk.min_free_gb"
      label={msg.keep_free()}
      hint={msg.keep_free_hint()}
      as="number"
      step="any"
      unit={msg.unit_gb()}
    />
    <Advanced>
      <Setting
        k="handoff.stuck_after_min"
        label={msg.stuck_after()}
        hint={msg.stuck_after_hint()}
        as="number"
        unit={msg.unit_minutes()}
      />
    </Advanced>
  </SettingsForm>
);

const AutoDownload = () => (
  <SettingsForm title={msg.auto_download()}>
    <Setting
      k="follow.check_hours"
      label={msg.follow_check()}
      hint={msg.follow_check_hint()}
      as="number"
      unit={msg.unit_hours()}
    />
    <Advanced>
      <Setting
        k="follow.movie_wait_days"
        label={msg.follow_movie_wait()}
        hint={msg.follow_movie_wait_hint()}
        as="number"
        unit={msg.unit_days()}
      />
      <Setting k="follow.stale_days" label={msg.follow_stale()} as="number" unit={msg.unit_days()} />
    </Advanced>
  </SettingsForm>
);

export const DownloadsTab = () => (
  <div className="space-y-8">
    <Client />
    <SettingsPage>
      <OwnClient />
      <AfterDownload />
      <AutoDownload />
    </SettingsPage>
  </div>
);
