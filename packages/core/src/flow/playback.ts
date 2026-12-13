import { invalid, PlaybackOverlay, type PlaybackView } from "@skoop/contract";
import type { Config } from "../config";
import type { Db } from "../db";
import { getSetting, PLAYBACK_KEY, putSetting } from "../db/settings";
import { err, type R } from "@skoop/std/result";

export const playbackView = (config: Config, db: Db): R<PlaybackView> =>
  getSetting(db, PLAYBACK_KEY, PlaybackOverlay).map((saved) => {
    const fromConfig = config.playback.stream_while_downloading;
    if (fromConfig !== undefined) return { streamWhileDownloading: fromConfig, source: "config" };
    return saved
      ? { streamWhileDownloading: saved.stream_while_downloading, source: "web" }
      : { streamWhileDownloading: true, source: "default" };
  });

export const savePlayback = (config: Config, db: Db, p: PlaybackOverlay): R<PlaybackView> =>
  config.playback.stream_while_downloading !== undefined
    ? err(invalid("playback comes from config.toml; edit it there", "playback_from_config"))
    : putSetting(db, PLAYBACK_KEY, p).andThen(() => playbackView(config, db));
