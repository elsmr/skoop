import { invalid, PlaybackOverlay, type PlaybackView } from "@skoop/contract";
import type { Config } from "../config";
import type { Db } from "../db";
import { getSetting, PLAYBACK_KEY, putSetting } from "../db/settings";
import { err, ok, type R } from "@skoop/std/result";
import { clientsView } from "./clients";

// Off by default beside an external client: Play now downloads through the
// daemon's own engine, from this machine's IP, not through the client the
// owner set up (perhaps behind a VPN).
export const playbackView = (config: Config, db: Db): R<PlaybackView> => {
  const fromConfig = config.playback.stream_while_downloading;
  if (fromConfig !== undefined) return ok({ streamWhileDownloading: fromConfig, source: "config" });
  return getSetting(db, PLAYBACK_KEY, PlaybackOverlay).andThen((saved): R<PlaybackView> =>
    saved
      ? ok({ streamWhileDownloading: saved.stream_while_downloading, source: "web" })
      : clientsView(config, db).map((c) => ({ streamWhileDownloading: c.source === "builtin", source: "default" })),
  );
};

export const savePlayback = (config: Config, db: Db, p: PlaybackOverlay): R<PlaybackView> =>
  config.playback.stream_while_downloading !== undefined
    ? err(invalid("playback comes from config.toml; edit it there", "playback_from_config"))
    : putSetting(db, PLAYBACK_KEY, p).andThen(() => playbackView(config, db));
