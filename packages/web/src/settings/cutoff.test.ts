import { expect, test } from "bun:test";
import type { ProviderLink, SettingsPatch } from "@skoop/contract";
import { m as msg } from "@/paraglide/messages";
import { networkRisks, type Saving, signInRisks } from "./cutoff";

const of =
  (values: Record<string, unknown> = {}) =>
  (key: string) => ({
    value: values[key],
    default: key === "daemon.listen" ? "127.0.0.1:5700" : undefined,
    set: key in values,
  });
const saving = (link: Partial<ProviderLink> = {}, app = false): Saving => ({
  link: { password: true, roleFromGroups: false, managed: false, ...link },
  name: "elias",
  app,
});
const lan = { "daemon.listen": "0.0.0.0:5700" };
const oidc = { "auth.oidc.issuer": "https://id.example", "auth.oidc.name": "Halden ID" };
const name = "Halden ID";

const network = (patch: SettingsPatch, at: string, values = {}, who = saving()) =>
  networkRisks(patch, of(values), new URL(at), who);
const signIn = (patch: SettingsPatch, values = {}, who = saving()) => signInRisks(patch, of(values), who);

test("a list of addresses says whether the one in use is left out, and that nobody else gets in elsewhere", () => {
  const origins = { "daemon.origins": ["https://skoop.example/"] };
  const only = msg.risk_only_these();
  const first = network(origins, "https://skoop.example");
  expect(first).toEqual([only, msg.risk_network_back({ to: "http://127.0.0.1:5700" })]);
  expect(network(origins, "http://127.0.0.1:5700")).toEqual(first);
  expect(network(origins, "http://localhost:5700")).toContain(msg.risk_refuses({ at: "http://localhost:5700" }));
  // Its own address, or in a container the host's: a page cannot tell.
  const at = "http://192.168.1.7:5700";
  expect(network(origins, at, lan)).toContain(msg.risk_may_refuse({ at }));
  const more = { "daemon.origins": ["https://skoop.example", "http://nas:5700"] };
  expect(network(more, "https://skoop.example", { "daemon.origins": ["https://skoop.example"] })).toEqual([]);
  expect(network({ "daemon.origins": ["skoop.example"] }, at)).toEqual([]);
});

test("another listen address says where the page moves to, and that it opens Skoop to more of the network", () => {
  const here = "http://127.0.0.1:5700";
  expect(network({ "daemon.listen": "127.0.0.1:5800" }, here)[0]).toBe(
    msg.risk_moves({ at: here, to: "http://127.0.0.1:5800" }),
  );
  const listen = "0.0.0.0:5700";
  expect(network({ "daemon.listen": listen }, here)[0]).toBe(msg.risk_opens({ listen }));
  const vpn = { "daemon.listen": "100.64.0.2:5700" };
  expect(network({ "daemon.listen": listen }, "http://100.64.0.2:5700", vpn)[0]).toBe(msg.risk_opens({ listen }));
  const at = "http://192.168.1.7:5700";
  for (const own of ["127.0.0.1:5700", ":5700", null])
    expect(network({ "daemon.listen": own }, at, lan)[0]).toBe(msg.risk_moves({ at, to: here }));
  expect(network({ "daemon.listen": "0.0.0.0:5800" }, "https://skoop.example", lan)[0]).toBe(
    msg.risk_moves_proxy({ at: "https://skoop.example", listen: "0.0.0.0:5800" }),
  );
});

test("without https in the list the provider's sign-in stops, which shuts out an owner without a password", () => {
  const off = msg.risk_provider_off({ name });
  const patch = { "daemon.origins": ["http://192.168.1.7:5700"] };
  const risks = network(patch, "http://192.168.1.7:5700", oidc, saving({ password: false }));
  expect(risks).toEqual(expect.arrayContaining([off, msg.risk_no_password(), msg.risk_claim_back({ name: "elias" })]));
  expect(network({ "daemon.origins": ["https://skoop.example"] }, "https://skoop.example", oidc)).not.toContain(off);
  expect(network({ "daemon.origins": null }, "https://a.example", { "daemon.origins": ["https://a.example"] })[0]).toBe(
    msg.risk_no_list_https({ at: "https://a.example" }),
  );
});

test("who gets in: everyone at the provider without groups, whichever list was the last to go", () => {
  const everyone = msg.risk_everyone({ name });
  expect(signIn({ "auth.session_days": 3 }, oidc)).toEqual([]);
  expect(signIn(oidc)[0]).toBe(everyone);
  const sent = { ...oidc, "auth.scim.token": true, "auth.scim.viewer_groups": ["family"] };
  expect(signIn({ "auth.scim.viewer_groups": null, "auth.scim.token": null }, sent)[0]).toBe(everyone);
  expect(signIn({ "auth.oidc.viewer_groups": null }, { ...oidc, "auth.oidc.viewer_groups": ["family"] })[0]).toBe(
    everyone,
  );
  expect(signIn({ "auth.oidc.issuer": "https://b.example" }, sent)).not.toContain(everyone);
});

test("groups, and the scopes they may come with, say what they do and whether that includes the person saving", () => {
  const groups = { "auth.oidc.viewer_groups": ["family"] };
  const decide = msg.risk_groups({ name });
  expect(signIn(groups, oidc)[0]).toBe(decide);
  expect(signIn(groups, oidc)).not.toContain(msg.risk_groups_you({ name }));
  expect(signIn(groups, oidc, saving({ linked: {} }))).toContain(msg.risk_groups_you({ name }));
  expect(signIn({ "auth.oidc.scopes": ["openid"] }, { ...oidc, ...groups })).toContain(decide);
  expect(signIn({ "auth.scim.owner_groups": ["admins"] }, oidc)).toContain(msg.risk_unsent());
});

test("whatever may stop the provider's sign-in warns an owner who has no password", () => {
  const alone = saving({ linked: {}, password: false });
  const none = Object.fromEntries(Object.keys(oidc).map((k) => [k, null]));
  for (const patch of [
    { "auth.oidc.client_secret": "x" },
    { "auth.oidc.allow_http": false },
    { "auth.oidc.issuer": "https://b.example" },
    none,
  ]) {
    expect(signIn(patch, oidc, alone)).toContain(msg.risk_no_password());
    expect(signIn(patch, oidc)).not.toContain(msg.risk_no_password());
  }
  expect(signIn({ "auth.oidc.client_id": "x" }, oidc)).toEqual([]);
  expect(signIn(none, oidc, { ...alone, app: true }).at(-1)).toBe(msg.risk_claim_back_app());
  expect(signIn({ "auth.oidc.allow_http": true }, oidc)[0]).toBe(msg.risk_oidc_http());
});
