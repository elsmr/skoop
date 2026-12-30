import { useState } from "react";
import { Button, Callout, Input, Skeleton } from "@skoop/ui";
import { m as msg } from "@/paraglide/messages";
import { signInRisks } from "./cutoff";
import { Advanced, risksOf, Setting, SettingsForm, SettingsPage, text, texts, useSaving, useStore } from "./Setting";

const OIDC = "auth.oidc";
const SCIM = "auth.scim";
const OIDC_KEYS = [
  "issuer",
  "client_id",
  "client_secret",
  "name",
  "scopes",
  "owner_groups",
  "manager_groups",
  "viewer_groups",
  "groups_claim",
  "allow_http",
].map((k) => `${OIDC}.${k}`);
const SCIM_KEYS = ["token", "token_expires", "owner_groups", "manager_groups", "viewer_groups", "allow_http"].map(
  (k) => `${SCIM}.${k}`,
);

const Staying = () => (
  <SettingsForm title={msg.stay_title()}>
    <Setting
      k="auth.refresh_days"
      label={msg.stay_refresh()}
      hint={msg.stay_refresh_hint()}
      as="number"
      unit={msg.unit_days()}
    />
    <Advanced>
      <Setting
        k="auth.session_days"
        label={msg.stay_session()}
        hint={msg.stay_session_hint()}
        as="number"
        unit={msg.unit_days()}
      />
      <Setting
        k="auth.access_minutes"
        label={msg.stay_access()}
        hint={msg.stay_access_hint()}
        as="number"
        unit={msg.unit_minutes()}
      />
      <Setting
        k="auth.media_hours"
        label={msg.stay_media()}
        hint={msg.stay_media_hint()}
        as="number"
        unit={msg.unit_hours()}
      />
    </Advanced>
  </SettingsForm>
);

const Groups = ({ at }: { at: typeof OIDC | typeof SCIM }) => (
  <>
    <p className="text-meta text-muted-foreground">{msg.provider_groups()}</p>
    <Setting k={`${at}.owner_groups`} label={msg.provider_owner_groups()} as="lines" />
    <Setting k={`${at}.manager_groups`} label={msg.provider_manager_groups()} as="lines" />
    <Setting k={`${at}.viewer_groups`} label={msg.provider_viewer_groups()} as="lines" />
  </>
);

// What the provider is to be told, to be copied from here.
const Tell = ({ label, address }: { label: string; address: string }) => (
  <p className="text-meta text-muted-foreground">
    {label} <code className="text-foreground wrap-anywhere select-all">{address}</code>
  </p>
);

// 32 random bytes: more than the token has to be, as config.ts asks for.
const newToken = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");

const Token = () => {
  const { of } = useStore();
  // Shown only while it is the one just made, for the provider to be given.
  const [made, setMade] = useState<string>();
  return (
    <Setting
      k={`${SCIM}.token`}
      label={msg.scim_token()}
      hint={msg.scim_token_hint()}
      wrong={msg.scim_token_wrong()}
      as="own"
    >
      {({ id, value, set, locked, describedBy }) => (
        <>
          <div className="flex items-center gap-2">
            <Input
              id={id}
              aria-describedby={describedBy}
              type={made !== undefined && value === made ? "text" : "password"}
              autoComplete="new-password"
              spellCheck={false}
              readOnly={locked}
              value={typeof value === "string" ? value : ""}
              placeholder={of(`${SCIM}.token`).set ? msg.setting_secret_saved() : undefined}
              onChange={(e) => set(e.target.value)}
              className="font-mono text-meta"
            />
            {!locked && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  const token = newToken();
                  setMade(token);
                  set(token);
                }}
              >
                {msg.scim_make()}
              </Button>
            )}
          </div>
          {made !== undefined && value === made && <p className="mt-1 text-2xs text-warning">{msg.scim_copy_now()}</p>}
        </>
      )}
    </Setting>
  );
};

const Provider = () => {
  const { of } = useStore();
  const saving = useSaving();
  const [settingUp, setSettingUp] = useState(false);
  const origins = texts(of("daemon.origins").value);
  // Where the provider's sign-in works, which is on https unless told otherwise.
  const main = origins.find((o) => o.startsWith("https:")) ?? origins[0];
  const base = main === undefined ? location.origin : new URL(main).origin;
  const inUse = of(`${OIDC}.issuer`).set;
  const name = text(of(`${OIDC}.name`).value);
  if (!saving) return <Skeleton className="h-24" />;
  const ask = (patch: Record<string, unknown>) => risksOf(signInRisks(patch, of, saving));
  if (!inUse && !settingUp)
    return (
      <div className="flex items-center justify-between gap-4">
        <div>
          <h3 className="text-body font-medium">{msg.provider_title()}</h3>
          <p className="mt-0.5 text-meta text-muted-foreground">{msg.provider_about()}</p>
        </div>
        <Button variant="outline" size="sm" onClick={() => setSettingUp(true)}>
          {msg.provider_set_up()}
        </Button>
      </div>
    );
  return (
    <>
      <SettingsForm
        title={msg.provider_title()}
        about={msg.provider_about()}
        clears={[...OIDC_KEYS, ...SCIM_KEYS]}
        removing={{
          title: msg.setting_remove_q({ name }),
          description: msg.provider_remove_hint({ name }),
        }}
        ask={ask}
      >
        {inUse && of(`${OIDC}.allow_http`).value !== true && !origins.some((o) => o.startsWith("https:")) && (
          <Callout tone="warning">{msg.provider_needs_https()}</Callout>
        )}
        <Setting
          k={`${OIDC}.issuer`}
          label={msg.provider_issuer()}
          hint={msg.provider_issuer_hint()}
          mono
          placeholder="https://id.example.com"
        />
        <Setting k={`${OIDC}.client_id`} label={msg.provider_client_id()} />
        <Setting k={`${OIDC}.client_secret`} label={msg.provider_client_secret()} />
        <Tell label={msg.provider_redirect()} address={`${base}/oauth/oidc/callback`} />
        <Advanced>
          <Setting k={`${OIDC}.name`} label={msg.provider_name()} />
          <Tell label={msg.provider_logout()} address={`${base}/oauth/oidc/backchannel-logout`} />
          <Groups at={OIDC} />
          <Setting k={`${OIDC}.groups_claim`} label={msg.provider_claim()} mono />
          <Setting k={`${OIDC}.scopes`} label={msg.provider_scopes()} wrong={msg.provider_scopes_wrong()} as="lines" />
          <Setting k={`${OIDC}.allow_http`} label={msg.provider_http()} hint={msg.provider_http_hint()} as="switch" />
        </Advanced>
      </SettingsForm>
      {(inUse || of(`${SCIM}.token`).set) && (
        <SettingsForm
          title={msg.scim_title()}
          about={msg.scim_about()}
          clears={SCIM_KEYS}
          removing={{ title: msg.scim_remove_q(), description: msg.scim_remove_hint() }}
          ask={ask}
        >
          <Tell label={msg.scim_address()} address={`${base}/scim/v2`} />
          <Token />
          <Setting k={`${SCIM}.token_expires`} label={msg.scim_expires()} hint={msg.scim_expires_hint()} as="date" />
          <Advanced>
            <Groups at={SCIM} />
            <Setting k={`${SCIM}.allow_http`} label={msg.provider_http()} hint={msg.scim_http_hint()} as="switch" />
          </Advanced>
        </SettingsForm>
      )}
    </>
  );
};

export const SignInTab = () => (
  <SettingsPage>
    <Staying />
    <Provider />
  </SettingsPage>
);
