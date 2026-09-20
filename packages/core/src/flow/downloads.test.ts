import { expect, test } from "bun:test";
import { LIBRARY_DEFAULTS, parseConfig } from "../config";
import { openDb } from "../db";
import { DOWNLOADS_KEY, type DownloadsOverlay, putSetting } from "../db/settings";
import { errAsync, fail } from "../result";
import { unwrap } from "../test";
import type { Downloader } from "../types";
import { activeDownloaders, downloadsView } from "./downloads";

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
const saved: DownloadsOverlay = { kind: "qbittorrent", url: "http://web:8080", user: "u" };

test("downloads: a web-saved client goes in front of builtin", () => {
  const db = fresh();
  expect(downloadsView(cfg(), db)._unsafeUnwrap()).toEqual({ source: "builtin" });
  putSetting(db, DOWNLOADS_KEY, saved)._unsafeUnwrap();
  expect(downloadsView(cfg(), db)._unsafeUnwrap()).toEqual({ source: "web", external: saved });
  expect(
    activeDownloaders(cfg(), db, [builtin])
      ._unsafeUnwrap()
      .map((d) => d.name),
  ).toEqual(["qbittorrent", "builtin"]);
});

test("downloads: config.toml locks the client and the web overlay is ignored", () => {
  const db = fresh();
  putSetting(db, DOWNLOADS_KEY, saved)._unsafeUnwrap();
  const config = cfg({ transmission: { url: "http://toml:9091" } });
  expect(downloadsView(config, db)._unsafeUnwrap()).toEqual({
    source: "config",
    external: { kind: "transmission", url: "http://toml:9091" },
  });
  expect(activeDownloaders(config, db, [builtin])._unsafeUnwrap()).toEqual([builtin]);
});
