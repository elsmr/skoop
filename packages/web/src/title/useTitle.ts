import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "@skoop/ui";
import type { ItemDetail, MediaFile, PlayLink } from "@skoop/contract";
import { items } from "@/api/items";
import { useLive } from "@/api/status";
import { diskMoments, liveSeasons } from "./live";

// What the title page shows of one title: the detail, the media servers that
// have it, the files on disk or still downloading. `reload` fetches all three
// again, `reloadFiles` the files. One title per mount: the page is keyed on it.
// Episodes follow the live snapshot; the rest is fetched again whenever the
// snapshot or the files say something landed on disk.
export const useTitle = (imdbId: string) => {
  const [fetched, setDetail] = useState<ItemDetail>();
  const [links, setLinks] = useState<PlayLink[]>();
  const [files, setFiles] = useState<MediaFile[]>();
  const snap = useLive((l) => l.snapshot);
  const reloadFiles = useCallback(() => {
    void items
      .files(imdbId)
      .unwrapOr([])
      .then((fs) => {
        setFiles(fs);
        // Something to play: warm the player's chunk so Play does not wait on it.
        if (fs.length) void import("@/player/PlayerPage");
      });
  }, [imdbId]);
  const reload = useCallback(() => {
    void items.get(imdbId).match(setDetail, (f) => toast.error(f.message));
    void items.play(imdbId).unwrapOr([]).then(setLinks);
    reloadFiles();
  }, [imdbId, reloadFiles]);
  // oxlint-disable-next-line react/set-state-in-effect -- reload sets state only once its fetches answer
  useEffect(reload, [reload]);
  const moments = diskMoments(snap, files, imdbId);
  const seen = useRef<string>(undefined);
  useEffect(() => {
    if (moments === undefined) return;
    if (seen.current !== undefined && seen.current !== moments) reload();
    seen.current = moments;
  }, [moments, reload]);
  const detail = fetched && { ...fetched, seasons: liveSeasons(fetched.seasons, snap?.downloads, imdbId) };
  return { detail, links, files, reload, reloadFiles };
};
