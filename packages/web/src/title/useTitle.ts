import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import type { ItemDetail, MediaFile, PlayLink } from "@skoop/contract";
import { items } from "@/api/items";

// What the title page shows of one title: the detail, the media servers that
// have it, the files on disk or still downloading. `reload` fetches all three
// again, `reloadFiles` the files. One title per mount: the page is keyed on it.
export const useTitle = (imdbId: string) => {
  const [detail, setDetail] = useState<ItemDetail>();
  const [links, setLinks] = useState<PlayLink[]>();
  const [files, setFiles] = useState<MediaFile[]>();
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
  return { detail, links, files, reload, reloadFiles };
};
