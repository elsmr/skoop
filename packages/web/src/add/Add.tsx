import { Play, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { toast, Button } from "@skoop/ui";
import { useLocation } from "wouter";
import { startDownload, startPlayNow } from "@/title/report";
import { playNow } from "@/title/play";
import { seedOf } from "@/title/seed";
import { useFetched } from "@/shared/hooks";
import { type Tab } from "@/library/filters";
import { m as msg } from "@/paraglide/messages";
import type { SearchHit } from "@skoop/contract";
import { items } from "@/api/items";
import { playback as playbackSetting } from "@/api/settings";

// The catalogue's answer for `term`, asked after a pause in typing. The
// previous answer stays up while the next one runs.
export const useCatalogue = (term: string, kind: Tab, on: boolean) => {
  const key = `${kind}:${term}`;
  const [found, setFound] = useState<{ key: string; hits: SearchHit[] }>();
  const [playback] = useFetched(() => playbackSetting.get());
  const streams = playback?.streamWhileDownloading === true;
  // Play now shows the player at once, so its chunk has to be here.
  useEffect(() => {
    if (streams) void import("@/player/PlayerPage");
  }, [streams]);
  const ready = on && term.length >= 2;
  useEffect(() => {
    if (!ready) return;
    let stale = false;
    const t = setTimeout(
      () =>
        void items.search(term, kind === "all" ? undefined : kind).match(
          (hits) => {
            if (!stale) setFound({ key, hits });
          },
          (f) => {
            if (stale) return;
            setFound({ key, hits: [] });
            toast.error(f.message);
          },
        ),
      300,
    );
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [ready, term, kind, key]);
  return {
    hits: ready ? found?.hits : undefined,
    busy: ready && found?.key !== key,
    // Play while downloading is on, so Play now is offered.
    streams,
  };
};

// Asks for a catalogue title and leaves the search for it at once: Play now
// for the player, on the first episode of a series until its detail says which
// one that is; Add (every aired season of a series) for the title's page.
export const useAsk = (onLeave: () => void) => {
  const [, navigate] = useLocation();
  const failed = (f: { message: string }) => toast.error(f.message);
  return {
    playNow: (h: SearchHit) => {
      onLeave();
      void startPlayNow(
        { imdbId: h.imdbId, seed: seedOf(h) },
        h.kind === "movie" ? "movie" : "S01E01",
        items.get(h.imdbId).map((d) => playNow(d)),
        navigate,
      ).orTee(failed);
    },
    add: (h: SearchHit) => {
      onLeave();
      void startDownload({ imdbId: h.imdbId, seed: seedOf(h) }, {}, navigate).orTee(failed);
    },
  };
};

// Play now and Add for a title from the catalogue. Choosing the release by
// hand is on the title page, which the row itself opens. Pointer only: the
// keyboard has ⌘↵ on the row for Play now, and the title page for Add.
export const CatalogueActions = ({
  h,
  streams,
  onPlayNow,
  onAdd,
}: {
  h: SearchHit;
  streams: boolean;
  onPlayNow: () => void;
  onAdd: () => void;
}) => (
  <span className="flex shrink-0 items-center gap-1.5">
    {streams && (
      <Button size="xs" variant="secondary" tabIndex={-1} icon={<Play />} onClick={onPlayNow}>
        <span className="max-sm:sr-only">{msg.play_now()}</span>
      </Button>
    )}
    <Button
      size="xs"
      variant="secondary"
      tabIndex={-1}
      icon={<Plus />}
      aria-label={msg.search_add_title({ name: h.year ? `${h.title} (${h.year})` : h.title })}
      onClick={onAdd}
    >
      <span className="max-sm:sr-only">{msg.search_add()}</span>
    </Button>
  </span>
);
