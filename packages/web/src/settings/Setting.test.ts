import { expect, test } from "bun:test";
import type { SettingView } from "@skoop/contract";
import { changes } from "./Setting";

const saved: Record<string, Partial<SettingView>> = {
  "disk.min_free_gb": { value: 5, source: "web" },
  "follow.check_hours": { value: 6, source: "default" },
  "enrich.subtitles.languages": { value: ["en"], source: "web" },
  "metadata.tmdb.api_key": { secret: true, set: true, source: "web" },
};
const of = (key: string): SettingView => ({
  key,
  source: "default",
  locked: false,
  secret: false,
  set: false,
  restart: false,
  pending: false,
  ...saved[key],
});

test("only what differs from what is saved is sent, trimmed; an emptied field goes back to its default", () => {
  expect(
    changes(
      {
        "disk.min_free_gb": "",
        "follow.check_hours": "",
        "enrich.subtitles.languages": ["en"],
        "players.plex.url": " http://nas:32400 ",
        "auth.oidc.owner_groups": ["admins ", ""],
        "enrich.subtitles.opensubtitles.pass": " p ",
      },
      of,
    ),
  ).toEqual({
    "disk.min_free_gb": null,
    "players.plex.url": "http://nas:32400",
    "auth.oidc.owner_groups": ["admins"],
    "enrich.subtitles.opensubtitles.pass": " p ",
  });
});

test("an emptied secret field leaves the saved secret alone, and no languages is a choice of its own", () => {
  expect(changes({ "metadata.tmdb.api_key": "", "enrich.subtitles.languages": [] }, of)).toEqual({
    "enrich.subtitles.languages": [],
  });
});
