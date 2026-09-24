import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import type { Candidates, ItemDetail, MediaFile, PlayLink } from "@skoop/contract";
import { items } from "@/api/items";

// What the title page shows of one title: the detail, the media servers that
// have it, the files on disk. `reload` fetches all three again. One title per
// mount: the page is keyed on it.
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
  // oxlint-disable-next-line react/set-state-in-effect -- reload sets state only once its fetches answer
  useEffect(reload, [reload]);
  return { detail, links, files, reload };
};

// The releases the indexers offer for the movie or one season, judged against
// `profile`. Unset while closed, `data` unset while loading; an open list
// follows the profile. Until the user opens or closes one, `auto` decides
// whether the movie's list is open.
export const useCandidates = (imdbId: string, profile: string | undefined, auto: boolean) => {
  const [chosen, setChosen] = useState<{ season?: number } | null>();
  const [answer, setAnswer] = useState<{ key: string; data: Candidates }>();
  const want = chosen === undefined ? (auto ? {} : undefined) : (chosen ?? undefined);
  const isOpen = want !== undefined;
  const season = want?.season;
  const key = `${imdbId} ${season} ${profile}`;
  useEffect(() => {
    if (!isOpen) return;
    let stale = false;
    void items.candidates(imdbId, { season, quality: profile }).match(
      (data) => {
        if (!stale) setAnswer({ key, data });
      },
      (f) => {
        if (stale) return;
        setChosen(null);
        toast.error(f.message);
      },
    );
    return () => {
      stale = true;
    };
  }, [isOpen, imdbId, season, profile, key]);
  const close = () => setChosen(null);
  return {
    cands: want && { season, data: answer?.key === key ? answer.data : undefined },
    open: (s?: number) => setChosen({ season: s }),
    // A second press on the same list closes it.
    toggle: (s?: number) => (isOpen && season === s ? close() : setChosen({ season: s })),
    close,
  };
};
