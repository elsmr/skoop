import { expect, test } from "bun:test";
import { LIBRARY_DEFAULTS, parseConfig } from "../config";
import { openDb } from "../db";
import type { ClientsOverlay, Downloader } from "@skoop/contract";
import { CLIENTS_KEY, putSetting } from "../db/settings";
import { unwrap } from "../test";
import { activeDownloaders, clearClients, clientsView, saveClients } from "./clients";
import { errAsync, fail } from "@skoop/std/result";

const fresh = () => openDb(":memory:")._unsafeUnwrap();
const cfg = (clients: Record<string, unknown> = {}) => unwrap(parseConfig({ library: LIBRARY_DEFAULTS, clients }));
const off = () => errAsync(fail("test", "not called"));
const builtin: Downloader = {
  name: "builtin",
  add: off,
  list: off,
  remove: off,
  hook: () => ({ install: off, uninstall: off, status: off }),
  downloadDir: off,
  test: () => Promise.resolve({ name: "builtin", ok: false }),
};
const saved: ClientsOverlay = { kind: "qbittorrent", url: "http://web:8080", user: "u" };

test("clients: a web-saved client goes in front of builtin", () => {
  const db = fresh();
  expect(clientsView(cfg(), db)._unsafeUnwrap()).toEqual({ source: "builtin" });
  putSetting(db, CLIENTS_KEY, saved)._unsafeUnwrap();
  expect(clientsView(cfg(), db)._unsafeUnwrap()).toEqual({ source: "web", external: saved });
  expect(
    activeDownloaders(cfg(), db, [builtin])
      ._unsafeUnwrap()
      .map((d) => d.name),
  ).toEqual(["qbittorrent", "builtin"]);
});

test("clients: a saved password is never shown; leaving it out keeps it for the same address and user only", async () => {
  const db = fresh();
  const seen: (string | null)[] = [];
  const web = Bun.serve({
    port: 0,
    fetch: (req) => {
      seen.push(req.headers.get("authorization"));
      return Response.json({ result: "success", arguments: { version: "4", "download-dir": "/d" } });
    },
  });
  const at: ClientsOverlay = { kind: "transmission", url: `http://127.0.0.1:${web.port}`, user: "u" };
  const basic = (pass: string) => `Basic ${btoa(`u:${pass}`)}`;
  const first = await saveClients(cfg(), db, { ...at, pass: "hunter2" });
  expect(first).toBeOk({ source: "web", external: { ...at, pass_saved: true } });
  expect(await saveClients(cfg(), db, { ...at, download_dir: "/d" })).toBeOk(expect.anything());
  expect(new Set(seen)).toEqual(new Set([basic("hunter2")]));
  const other = await saveClients(cfg(), db, { ...at, url: `http://localhost:${web.port}` });
  expect(other).toBeOk({ source: "web", external: { ...at, url: `http://localhost:${web.port}` } });
  expect(seen.at(-1)).not.toBe(basic("hunter2"));
  await web.stop(true);
  expect(await saveClients(cfg(), db, { ...at, url: "http://u:hunter2@nas:9091" })).toBeErr(
    expect.objectContaining({ scope: "invalid" }),
  );
  unwrap(putSetting(db, CLIENTS_KEY, { ...at, url: "http://u:hunter2@nas:9091" }));
  expect(unwrap(clientsView(cfg(), db)).external?.url).toBe("http://nas:9091");
});

test("clients: config.toml locks the client and the web overlay is ignored", () => {
  const db = fresh();
  putSetting(db, CLIENTS_KEY, saved)._unsafeUnwrap();
  const config = cfg({ transmission: { url: "http://toml:9091" } });
  expect(clientsView(config, db)._unsafeUnwrap()).toEqual({
    source: "config",
    external: { kind: "transmission", url: "http://toml:9091" },
  });
  expect(activeDownloaders(config, db, [builtin])._unsafeUnwrap()).toEqual([builtin]);
});

test("clients: one from config.toml can be neither replaced nor cleared from the web", async () => {
  const db = fresh();
  const config = cfg({ transmission: { url: "http://toml:9091" } });
  const locked = expect.objectContaining({ scope: "invalid", code: "client_from_config" });
  expect(await saveClients(config, db, saved)).toBeErr(locked);
  expect(await clearClients(config, db)).toBeErr(locked);
});
