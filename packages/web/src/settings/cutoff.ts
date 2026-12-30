import type { ProviderLink, SettingsPatch, SettingView } from "@skoop/contract";
import { m as msg } from "@/paraglide/messages";

// What a change to the network or to signing in does, to be said before it is
// saved: a wrong one keeps out everybody, whoever is saving it included.

type Of = (key: string) => Pick<SettingView, "value" | "default" | "set" | "source">;
const LISTEN = "daemon.listen";
const ORIGINS = "daemon.origins";

const after = (patch: SettingsPatch, of: Of, key: string): unknown =>
  key in patch ? (patch[key] ?? of(key).default) : (of(key).value ?? of(key).default);
const text = (x: unknown) => (typeof x === "string" ? x : "");

const split = (listen: string) => {
  const i = listen.lastIndexOf(":");
  return { host: listen.slice(0, i), port: listen.slice(i + 1) };
};
const isLoopback = (host: string) => /^(localhost|127(\.\d+){3}|\[::1\])$/.test(host);
const isEverywhere = (host: string) => host === "" || host === "0.0.0.0";
const isIp = (host: string) => /^(\d+(\.\d+){3}|\[.*\])$/.test(host);
const portOf = (here: URL) => here.port || (here.protocol === "https:" ? "443" : "80");

// Whether the page at `here` is served from `listen` itself, no proxy between.
const servedFrom = (listen: string, here: URL) => {
  const { host, port } = split(listen);
  return (
    here.protocol === "http:" &&
    portOf(here) === port &&
    (isEverywhere(host) || host === here.hostname || (isLoopback(host) && isLoopback(here.hostname)))
  );
};

// As isOwnOrigin in core/config.ts, as far as a page can tell: Skoop's own IP
// addresses are let in whatever the list says, a name such as localhost is not.
const letsIn = (origins: unknown, listen: string, here: URL) =>
  !Array.isArray(origins) ||
  origins.some((o) => URL.canParse(String(o)) && new URL(String(o)).origin === here.origin) ||
  (here.protocol === "http:" && isIp(here.hostname) && portOf(here) === split(listen).port);

// Where Skoop can still be opened on its own machine, whatever the list says.
const wayBack = (listen: string) => {
  const { host, port } = split(listen);
  return `http://${isEverywhere(host) || host === "localhost" ? "127.0.0.1" : host}:${port}`;
};

export const networkRisks = (patch: SettingsPatch, of: Of, here: URL): string[] => {
  const before = text(of(LISTEN).value ?? of(LISTEN).default);
  const listen = text(after(patch, of, LISTEN));
  const origins = after(patch, of, ORIGINS);
  const moves = LISTEN in patch && listen !== before;
  const at = here.origin;
  const risks = [
    moves && isLoopback(split(before).host) && !isLoopback(split(listen).host) && msg.risk_opens({ listen }),
    moves &&
      !servedFrom(listen, here) &&
      (servedFrom(before, here) ? msg.risk_moves({ at, to: wayBack(listen) }) : msg.risk_moves_proxy({ at, listen })),
    (moves || ORIGINS in patch) && !letsIn(origins, listen, here) && msg.risk_refuses({ at }),
    ORIGINS in patch &&
      of("auth.oidc.issuer").set &&
      of("auth.oidc.allow_http").value !== true &&
      !(Array.isArray(origins) && origins.some((o) => /^https:/i.test(String(o)))) &&
      msg.risk_provider_off({ name: text(of("auth.oidc.name").value) }),
    ORIGINS in patch &&
      !Array.isArray(origins) &&
      (here.protocol === "https:" ? msg.risk_no_list_https({ at }) : msg.risk_no_list()),
  ].filter((x) => x !== false);
  return risks.length > 0 ? [...risks, msg.risk_network_back({ to: wayBack(listen) })] : [];
};

const LISTS = ["owner_groups", "manager_groups", "viewer_groups"];
const WHO = /^auth\.oidc\.(issuer|client_id)$/;

// `link` is how the person saving signs in themselves.
export const signInRisks = (patch: SettingsPatch, of: Of, link: ProviderLink | undefined): string[] => {
  const name = text(after(patch, of, "auth.oidc.name"));
  const changed = Object.keys(patch);
  const decides = (at: string) => LISTS.some((list) => Array.isArray(after(patch, of, `${at}.${list}`)));
  const touched = (at: string, keys: string[]) => keys.some((k) => `${at}.${k}` in patch);
  const groups =
    (decides("auth.oidc") && touched("auth.oidc", [...LISTS, "groups_claim"])) ||
    (decides("auth.scim") && touched("auth.scim", LISTS));
  const open =
    after(patch, of, "auth.oidc.issuer") !== undefined &&
    !decides("auth.oidc") &&
    touched("auth.oidc", [...LISTS, "issuer"]);
  const other = changed.some((k) => WHO.test(k) && of(k).set);
  const onlyWayIn = link?.password === false;
  const risks = [
    open && msg.risk_everyone({ name }),
    groups && msg.risk_groups({ name }),
    groups && link?.linked !== undefined && msg.risk_groups_you({ name }),
    other && msg.risk_other_provider(),
    other && onlyWayIn && msg.risk_no_password(),
    patch["auth.oidc.allow_http"] === true && msg.risk_oidc_http(),
    patch["auth.scim.allow_http"] === true && msg.risk_scim_http(),
  ].filter((x) => x !== false);
  return risks.length > 0 ? [...risks, msg.risk_claim_back()] : [];
};
