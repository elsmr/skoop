import { expect, test } from "bun:test";
import type { ProviderLink } from "@skoop/contract";
import { m as msg } from "@/paraglide/messages";
import { networkRisks, signInRisks } from "./cutoff";

const of =
  (values: Record<string, unknown> = {}) =>
  (key: string) => ({
    value: values[key],
    default: key === "daemon.listen" ? "127.0.0.1:5700" : key === "auth.oidc.name" ? "OpenID Connect" : undefined,
    set: key in values,
    source: key in values ? ("web" as const) : ("default" as const),
  });
const lan = { "daemon.listen": "0.0.0.0:5700" };
const network = (patch: Record<string, unknown>, at: string, values = {}) =>
  networkRisks(patch, of(values), new URL(at));

test("a list of addresses that leaves out the one in use is said to shut it out; one of Skoop's own IPs stays welcome", () => {
  const origins = { "daemon.origins": ["https://skoop.example/"] };
  expect(network(origins, "https://skoop.example")).toEqual([]);
  expect(network(origins, "http://192.168.1.7:5700", lan)).toEqual([]);
  expect(network(origins, "http://localhost:5700")).toContain(msg.risk_refuses({ at: "http://localhost:5700" }));
  expect(network(origins, "http://192.168.1.7:8080", lan)).toContain(
    msg.risk_refuses({ at: "http://192.168.1.7:8080" }),
  );
  expect(network(origins, "http://localhost:5700").at(-1)).toContain("http://127.0.0.1:5700");
});

test("another listen address says where the page moves to, and that it opens Skoop to the network", () => {
  const moved = network({ "daemon.listen": "127.0.0.1:5800" }, "http://127.0.0.1:5700");
  expect(moved[0]).toBe(msg.risk_moves({ at: "http://127.0.0.1:5700", to: "http://127.0.0.1:5800" }));
  expect(network({ "daemon.listen": "0.0.0.0:5700" }, "http://127.0.0.1:5700")[0]).toBe(
    msg.risk_opens({ listen: "0.0.0.0:5700" }),
  );
  expect(network({ "daemon.listen": "127.0.0.1:5700" }, "http://192.168.1.7:5700", lan)).toHaveLength(2);
  expect(network({ "daemon.listen": "0.0.0.0:5800" }, "https://skoop.example", lan)[0]).toBe(
    msg.risk_moves_proxy({ at: "https://skoop.example", listen: "0.0.0.0:5800" }),
  );
  expect(network({ "daemon.listen": null }, "http://192.168.1.7:5700", lan)).toHaveLength(2);
});

test("a moved port takes Skoop's own address off the ones always let in", () => {
  const values = { ...lan, "daemon.origins": ["https://skoop.example"] };
  expect(network({ "daemon.listen": "0.0.0.0:5800" }, "http://192.168.1.7:5700", values)).toContain(
    msg.risk_refuses({ at: "http://192.168.1.7:5700" }),
  );
});

test("clearing the list behind https says that signing in there stops", () => {
  const values = { "daemon.origins": ["https://skoop.example"] };
  expect(network({ "daemon.origins": null }, "https://skoop.example", values)[0]).toBe(
    msg.risk_no_list_https({ at: "https://skoop.example" }),
  );
});

test("a list without https says that the provider's sign-in stops", () => {
  const values = { "auth.oidc.issuer": "https://id.example", "auth.oidc.name": "Halden ID" };
  const off = msg.risk_provider_off({ name: "Halden ID" });
  expect(network({ "daemon.origins": ["http://192.168.1.7:5700"] }, "http://192.168.1.7:5700", values)).toContain(off);
  expect(network({ "daemon.origins": ["https://skoop.example"] }, "https://skoop.example", values)).toEqual([]);
});

test("groups, another provider and plain http are said, and whether they shut out the person saving", () => {
  const me = (link: Partial<ProviderLink>): ProviderLink => ({
    password: true,
    roleFromGroups: false,
    managed: false,
    ...link,
  });
  const set = of({ "auth.oidc.issuer": "https://id.example", "auth.oidc.name": "Halden ID" });
  const groups = { "auth.oidc.viewer_groups": ["family"] };
  expect(signInRisks({ "auth.session_days": 3 }, set, me({}))).toEqual([]);
  const everyone = msg.risk_everyone({ name: "Halden ID" });
  expect(
    signInRisks({ "auth.oidc.issuer": "https://id.example", "auth.oidc.name": "Halden ID" }, of(), me({}))[0],
  ).toBe(everyone);
  expect(signInRisks(groups, set, me({}))).toHaveLength(2);
  const grouped = of({ ...groups, "auth.oidc.issuer": "https://id.example", "auth.oidc.name": "Halden ID" });
  expect(signInRisks({ "auth.oidc.viewer_groups": null }, grouped, me({}))[0]).toBe(everyone);
  expect(signInRisks(groups, set, me({ linked: {} }))).toContain(msg.risk_groups_you({ name: "Halden ID" }));
  expect(signInRisks({ "auth.oidc.issuer": "https://b.example" }, set, me({ linked: {}, password: false }))).toContain(
    msg.risk_no_password(),
  );
  expect(signInRisks({ "auth.oidc.allow_http": true }, set, me({}))[0]).toBe(msg.risk_oidc_http());
});
