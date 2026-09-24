import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import type { Candidates, ItemDetail, MediaFile, PlayLink } from "@skoop/contract";
import { items } from "@/api/items";

// What the title page shows of one title: the detail, the media servers that
// have it, the files on disk. `reload` fetches all three again; another title
// starts from nothing.
export const useTitle = (imdbId: string) => {
  const [detail, setDetail] = useState<ItemDetail>();
  const [links, setLinks] = useState<PlayLink[]>();
  const [files, setFiles] = useState<MediaFile[]>();
  const reload = useCallback(() => {
    void items.get(imdbId).match(setDetail, (f) => toast.error(f.message));
    void items.play(imdbId).unwrapOr([]).then(setLinks);
    void items
      .files(imdbId)
      .unwrapOr([])
      .then((fs) => {
        setFiles(fs);
        // Something to play: warm the player's chunk so Play does not wait on it.
        if (fs.length) void import("@/player/PlayerPage");
      });
  }, [imdbId]);
  useEffect(() => {
    setDetail(undefined);
    setLinks(undefined);
    setFiles(undefined);
    reload();
  }, [reload]);
  return { detail, links, files, reload };
};

// The releases the indexers offer for the movie or one season, judged against
// `profile`. Unset while closed, `data` unset while loading; an open list
// follows the profile.
export const useCandidates = (imdbId: string, profile: string | undefined) => {
  const [cands, setCands] = useState<{ season?: number; data?: Candidates }>();
  const open = async (season?: number) => {
    setCands({ season });
    await items.candidates(imdbId, { season, quality: profile }).match(
      (data) => setCands({ season, data }),
      (f) => {
        setCands(undefined);
        toast.error(f.message);
      },
    );
  };
  useEffect(() => setCands(undefined), [imdbId]);
  useEffect(() => {
    if (cands) void open(cands.season);
  }, [profile]);
  return {
    cands,
    open,
    // A second press on the same list closes it.
    toggle: (season?: number) => (cands && cands.season === season ? setCands(undefined) : open(season)),
    close: () => setCands(undefined),
  };
};
