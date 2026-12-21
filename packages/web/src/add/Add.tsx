import { Play, Plus } from "lucide-react";
import { useEffect, useState } from "react";
import { toast, Badge, Button } from "@skoop/ui";
import { useLocation } from "wouter";
import { reportAdd } from "@/title/report";
import { openPlayNow, playNow } from "@/title/play";
import { useFetched, useTask, useTasks } from "@/shared/hooks";
import { type Tab } from "@/library/filters";
import { m as msg } from "@/paraglide/messages";
import type { SearchHit } from "@skoop/contract";
import { items } from "@/api/items";
import { downloads } from "@/api/downloads";
import { playback as playbackSetting } from "@/api/settings";

// The catalogue's answer for `term`, asked after a pause in typing. The
// previous answer stays up while the next one runs.
export const useCatalogue = (term: string, kind: Tab, on: boolean) => {
  const key = `${kind}:${term}`;
  const [found, setFound] = useState<{ key: string; hits: SearchHit[] }>();
  const [playback] = useFetched(() => playbackSetting.get());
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
    streams: playback?.streamWhileDownloading === true,
  };
};

// Play now for a catalogue title: grab what plays first, then open the
// player on it while it downloads. `busy` is the title on its way.
export const usePlayNow = (onLeave: () => void) => {
  const [, navigate] = useLocation();
  const [busy, run] = useTasks<string>();
  const play = (imdbId: string) =>
    void run(
      imdbId,
      () => items.get(imdbId),
      (detail) => {
        const { request, key } = playNow(detail);
        void run(
          imdbId,
          () => downloads.add(request),
          (r) => {
            reportAdd(r, navigate);
            onLeave();
            openPlayNow(r, imdbId, key, navigate);
          },
        );
      },
    );
  return [busy, play] as const;
};

// Play now and Add for a title from the catalogue; Add takes the default
// grab (every aired season of a series). Choosing the release by hand is on
// the title page, which the row itself opens. Pointer only: the keyboard has
// ⌘↵ on the row for Play now, and the title page for Add.
export const CatalogueActions = ({
  h,
  streams,
  playing,
  onPlayNow,
  onAdded,
}: {
  h: SearchHit;
  streams: boolean;
  playing: boolean;
  onPlayNow: () => void;
  // The row is about to go, and the focused button with it.
  onAdded: () => void;
}) => {
  const [, navigate] = useLocation();
  const [busy, run] = useTask();
  const [added, setAdded] = useState(false);
  if (h.inLibrary || added)
    return (
      <Badge variant="secondary" className="shrink-0">
        {msg.in_library()}
      </Badge>
    );
  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {streams && (
        <Button
          size="xs"
          variant="secondary"
          tabIndex={-1}
          disabled={busy || playing}
          loading={playing}
          icon={<Play />}
          onClick={onPlayNow}
        >
          <span className="max-sm:sr-only">{msg.play_now()}</span>
        </Button>
      )}
      <Button
        size="xs"
        variant="secondary"
        tabIndex={-1}
        disabled={busy || playing}
        loading={busy}
        icon={<Plus />}
        aria-label={msg.search_add_title({ name: h.year ? `${h.title} (${h.year})` : h.title })}
        onClick={() =>
          void run(
            () => downloads.add({ imdbId: h.imdbId }),
            (r) => {
              reportAdd(r, navigate);
              if (!r.downloads.length) return;
              setAdded(true);
              onAdded();
            },
          )
        }
      >
        <span className="max-sm:sr-only">{msg.search_add()}</span>
      </Button>
    </span>
  );
};
