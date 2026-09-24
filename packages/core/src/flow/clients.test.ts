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
