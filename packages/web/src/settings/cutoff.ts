import type { ProviderLink, SettingsPatch, SettingView } from "@skoop/contract";
import { m as msg } from "@/paraglide/messages";

// What a change to the network or to signing in does, to be said before it is
// saved: a wrong one keeps out everybody, whoever is saving it included.

type Of = (key: string) => Pick<SettingView, "value" | "default" | "set">;
// Who is saving. `app`: in the desktop app, on the server it runs itself.
export type Saving = { link: ProviderLink; name: string; app: boolean };
const LISTEN = "daemon.listen";
const ORIGINS = "daemon.origins";

const after = (patch: SettingsPatch, of: Of, key: string): unknown =>
  key in patch ? (patch[key] ?? of(key).default) : (of(key).value ?? of(key).default);
const text = (x: unknown) => (typeof x === "string" ? x : "");
const said = (risks: (string | false)[]) => risks.filter((x) => x !== false);

const split = (listen: string) => {
  const i = listen.lastIndexOf(":");
  // The daemon reads no host as this one.
  return { host: listen.slice(0, i) || "127.0.0.1", port: listen.slice(i + 1) };
};
const EVERYWHERE = "0.0.0.0";
const isLoopbackIp = (host: string) => /^127(\.\d+){3}$/.test(host);
const isLoopback = (host: string) => host === "localhost" || isLoopbackIp(host);
const isIp = (host: string) => /^(\d+(\.\d+){3}|\[.*\])$/.test(host);
const portOf = (here: URL) => here.port || (here.protocol === "https:" ? "443" : "80");

// Whether the page at `here` is served from `listen` itself, no proxy between.
const servedFrom = (listen: string, here: URL) => {
  const { host, port } = split(listen);
  return (
    here.protocol === "http:" &&
    portOf(here) === port &&
    (host === EVERYWHERE || host === here.hostname || (isLoopback(host) && isLoopback(here.hostname)))
  );
};

// As isOwnOrigin in core/config.ts: Skoop's own IP addresses are let in
// whatever the list says. Only of loopback can a page be sure that it is one.
const letsIn = (origins: string[], listen: string, here: URL): "yes" | "perhaps" | "no" => {
  if (origins.some((o) => new URL(o).origin === here.origin)) return "yes";
  if (here.protocol !== "http:" || !isIp(here.hostname) || portOf(here) !== split(listen).port) return "no";
  return isLoopbackIp(here.hostname) ? "yes" : "perhaps";
};

// Where Skoop can still be opened on its own machine, whatever the list says.
const wayBack = (listen: string) => {
  const { host, port } = split(listen);
  return `http://${host === EVERYWHERE ? "127.0.0.1" : host}:${port}`;
};
const claimBack = ({ name, app }: Saving) => (app ? msg.risk_claim_back_app() : msg.risk_claim_back({ name }));

const listOf = (x: unknown) => (Array.isArray(x) ? x.map(String) : undefined);

export const networkRisks = (patch: SettingsPatch, of: Of, here: URL, saving: Saving): string[] => {
  const before = text(of(LISTEN).value ?? of(LISTEN).default);
  const listen = text(after(patch, of, LISTEN));
  const had = listOf(of(ORIGINS).value);
  const origins = listOf(after(patch, of, ORIGINS));
  // Refused when saved, with the reason.
  if (origins?.some((o) => !URL.canParse(o))) return [];
  const moves = LISTEN in patch && listen !== before;
  const lists = ORIGINS in patch;
  const at = here.origin;
  const [from, to] = [split(before).host, split(listen).host];
  const wider = (isLoopback(from) && !isLoopback(to)) || (from !== EVERYWHERE && to === EVERYWHERE);
  const mine = (moves || lists) && origins ? letsIn(origins, listen, here) : "yes";
  const provider = of("auth.oidc.issuer").set && of("auth.oidc.allow_http").value !== true;
  const providerOff = lists && provider && !origins?.some((o) => new URL(o).protocol === "https:");
  const risks = said([
    moves && wider && msg.risk_opens({ listen }),
    moves &&
      !servedFrom(listen, here) &&
      (servedFrom(before, here) ? msg.risk_moves({ at, to: wayBack(listen) }) : msg.risk_moves_proxy({ at, listen })),
    mine === "no" && msg.risk_refuses({ at }),
    mine === "perhaps" && msg.risk_may_refuse({ at }),
    lists && origins !== undefined && (!had || had.some((o) => !origins.includes(o))) && msg.risk_only_these(),
    lists &&
      origins === undefined &&
      (here.protocol === "https:" ? msg.risk_no_list_https({ at }) : msg.risk_no_list()),
    providerOff && msg.risk_provider_off({ name: text(of("auth.oidc.name").value) }),
    providerOff && !saving.link.password && msg.risk_no_password(),
  ]);
  if (risks.length === 0) return [];
  return [...risks, msg.risk_network_back({ to: wayBack(listen) }), ...(providerOff ? [claimBack(saving)] : [])];
};

const LISTS = ["owner_groups", "manager_groups", "viewer_groups"];

export const signInRisks = (patch: SettingsPatch, of: Of, saving: Saving): string[] => {
  const { link } = saving;
  const name = text(after(patch, of, "auth.oidc.name"));
  const touched = (at: string, keys: string[]) => keys.some((k) => `${at}.${k}` in patch);
  const decides = (at: string) => LISTS.some((list) => Array.isArray(after(patch, of, `${at}.${list}`)));
  const inUse = of("auth.oidc.issuer").set;
  const stays = "auth.oidc.issuer" in patch ? patch["auth.oidc.issuer"] !== null : inUse;
  const [byClaim, bySent] = [decides("auth.oidc"), decides("auth.scim")];
  const sentLists = touched("auth.scim", LISTS);
  const groups =
    (byClaim && touched("auth.oidc", [...LISTS, "groups_claim", "scopes"])) || (bySent && (sentLists || !inUse));
  const everyone = stays && !byClaim && !bySent && (touched("auth.oidc", [...LISTS, "issuer"]) || sentLists);
  const way = inUse && touched("auth.oidc", ["issuer", "client_id", "client_secret", "allow_http", "scopes"]);
  const risks = said([
    everyone && msg.risk_everyone({ name }),
    stays && groups && msg.risk_groups({ name }),
    stays && groups && link.linked !== undefined && msg.risk_groups_you({ name }),
    stays && bySent && sentLists && !byClaim && msg.risk_unsent(),
    stays && inUse && "auth.oidc.issuer" in patch && msg.risk_other_provider(),
    (way || (stays && groups)) && !link.password && msg.risk_no_password(),
    patch["auth.oidc.allow_http"] === true && msg.risk_oidc_http(),
    patch["auth.scim.allow_http"] === true && msg.risk_scim_http(),
  ]);
  if (risks.length === 0) return [];
  return [...risks, ...(stays && groups ? [msg.risk_groups_first()] : []), claimBack(saving)];
};
