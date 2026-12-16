import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { clientMetadata, isClientIdUrl } from "./cimd";
import "../test";

afterEach(() => mock.restore());

const serve = (respond: (url: string) => Response) => {
  const calls: string[] = [];
  const fake = (input: string | URL | Request) => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push(url);
    return Promise.resolve(respond(url));
  };
  spyOn(globalThis, "fetch").mockImplementation(Object.assign(fake, { preconnect: fetch.preconnect }));
  return calls;
};
const doc = (id: string, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  Response.json(
    { client_id: id, client_name: "Example", redirect_uris: ["http://127.0.0.1/cb"], ...extra },
    { headers },
  );

test("a client_id URL is https, has a path and is already in normal form", () => {
  expect(isClientIdUrl("https://app.example/client.json")).toBe(true);
  expect(isClientIdUrl("https://app.example:8443/c?v=1")).toBe(true);
  for (const id of [
    "http://app.example/client.json",
    "https://app.example/",
    "https://app.example",
    "https://user@app.example/c",
    "https://app.example/c#x",
    "https://app.example/a/../c",
    "https://app.example/%2e/c",
    "https://APP.example/c",
    "https://app.example:443/c",
    "skoop-web",
  ])
    expect(isClientIdUrl(id)).toBe(false);
});

test("hosts that are private, loopback, link-local or otherwise special are never fetched", async () => {
  const calls = serve((url) => doc(url));
  for (const id of [
    "https://127.0.0.1/c",
    "https://localhost/c",
    "https://[::1]/c",
    "https://10.1.2.3/c",
    "https://192.168.1.7/c",
    "https://169.254.169.254/latest",
    "https://100.64.0.1/c",
    "https://[fd00::1]/c",
    "https://[fe80::1]/c",
    "https://[::ffff:7f00:1]/c",
    "https://[64:ff9b::a00:1]/c",
  ])
    expect(await clientMetadata(id)).toBeErr(
      expect.objectContaining({ message: expect.stringContaining("private or special-use") }),
    );
  expect(calls).toEqual([]);
  expect(await clientMetadata("https://8.8.8.8/c")).toBeOk(expect.objectContaining({ id: "https://8.8.8.8/c" }));
  expect(await clientMetadata("https://[2606:4700::1111]/c")).toBeOk(expect.anything());
});

test("a document is a 200 JSON body under 5 kB that names its own URL and a public client", async () => {
  const id = "https://8.8.8.8/client.json";
  const refused = async (res: Response, says: string) => {
    serve(() => res);
    expect(await clientMetadata(id)).toBeErr(expect.objectContaining({ message: expect.stringContaining(says) }));
  };
  await refused(new Response(null, { status: 302, headers: { location: "https://8.8.8.8/elsewhere" } }), "302");
  await refused(new Response("{}", { headers: { "content-type": "text/html" } }), "JSON");
  await refused(doc(id, { pad: "x".repeat(6000) }), "5 kB");
  await refused(doc("https://8.8.8.8/other.json"), "client_id");
  await refused(doc(id, { token_endpoint_auth_method: "client_secret_basic" }), "public clients");
  await refused(doc(id, { token_endpoint_auth_methods_supported: ["private_key_jwt"] }), "public clients");
  await refused(doc(id, { redirect_uris: [] }), "redirect_uris");
  await refused(doc(id, { redirect_uris: ["http://app.example/cb"] }), "loopback");
  await refused(doc(id, { grant_types: ["client_credentials"] }), "authorization code");
  spyOn(globalThis, "fetch").mockRejectedValue(new Error("connect ECONNREFUSED 10.0.0.5:8443"));
  expect(await clientMetadata(id)).toBeErr(
    expect.objectContaining({
      message: "could not fetch the client's metadata document",
      cause: expect.objectContaining({ message: "connect ECONNREFUSED 10.0.0.5:8443" }),
    }),
  );

  serve(() => doc(id, { grant_types: ["authorization_code"] }, { "cache-control": "public, max-age=999999" }));
  const before = Date.now();
  const ok = (await clientMetadata(id))._unsafeUnwrap();
  expect(ok).toMatchObject({
    id,
    name: "Example",
    redirectUris: ["http://127.0.0.1/cb"],
    grants: ["authorization_code"],
  });
  expect(ok.expiresAt - before).toBeWithin(24 * 3600 * 1000, 24 * 3600 * 1000 + 1000);
  serve(() =>
    doc(id, { token_endpoint_auth_methods_supported: ["none", "private_key_jwt"] }, { "cache-control": "no-store" }),
  );
  const fresh = (await clientMetadata(id))._unsafeUnwrap();
  expect(fresh.grants).toEqual(["authorization_code", "refresh_token"]);
  expect(fresh.expiresAt - Date.now()).toBeWithin(59_000, 60_001);
});
