import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Art, cn, ProgressLine, Stepper } from "@skoop/ui";
import { today } from "@/library/model";
import { m as msg } from "@/paraglide/messages";
import { getLocale } from "@/paraglide/runtime";
import { Panel, PanelTitle } from "@/player/Panel";
import { PANEL_ROW, SettingRow } from "@/shared/StyleRows";
import { date, percent, runtime } from "@/shared/format";
import type { ItemDetail, WatchView } from "@skoop/contract";

type Season = ItemDetail["seasons"][number];
export type EpisodeRow = Season["episodes"][number];

// "Thursday" while it is the only one that could be meant, the date from a week on.
const airs = (iso: string) => {
  const days = (Date.parse(iso) - Date.parse(today())) / 86_400_000;
  return msg.title_airs({
    date: days < 7 ? new Date(`${iso}T00:00`).toLocaleDateString(getLocale(), { weekday: "long" }) : date(iso),
  });
};
// Still on its way: an episode a pack has delivered already is not, though the pack goes on.
const coming = (e: EpisodeRow) => e.active && !(e.owned && (e.progress ?? 0) >= 1);
export const arrival = (e: EpisodeRow) =>
  coming(e)
    ? e.progress
      ? msg.downloading_percent({ percent: percent(e.progress) })
      : msg.state_waiting()
    : e.owned
      ? undefined
      : e.aired === undefined
        ? msg.state_not_aired_yet()
        : e.aired > today()
          ? airs(e.aired)
          : msg.state_missing();

// A season at a time; one that is not on disk, or has not aired, is there to be seen but not played.
export const EpisodesPanel = ({
  seasons,
  playing,
  progress,
  marks,
  playable,
  onPlay,
}: {
  seasons: Season[];
  playing: string;
  // Of the one playing, 0–1.
  progress: number;
  marks?: WatchView[];
  playable: (key: string) => boolean;
  // The one playing too, which only closes the panel.
  onPlay: (key: string) => void;
}) => {
  const [at, setAt] = useState(() =>
    Math.max(
      0,
      seasons.findIndex((s) => s.episodes.some((e) => e.key === playing)),
    ),
  );
  const season = seasons[at] ?? seasons[0];
  if (!season) return null;
  const name = season.season === 0 ? msg.specials() : msg.season_n({ n: season.season });
  return (
    <Panel label={msg.title_episodes()}>
      {seasons.length > 1 ? (
        <SettingRow tone="panel">
          <Stepper
            tone="panel"
            label={msg.season()}
            text={name}
            now={season.season}
            atMin={at === 0}
            atMax={at === seasons.length - 1}
            ends={[<ChevronLeft key="before" />, <ChevronRight key="after" />]}
            onStep={(by) => setAt(at + by)}
          />
        </SettingRow>
      ) : (
        <PanelTitle>{name}</PanelTitle>
      )}
      {season.episodes.map((e) => {
        const current = e.key === playing;
        const can = current || playable(e.key);
        const mark = marks?.find((r) => r.key === e.key);
        const seen = current ? progress : mark?.watched ? 1 : mark?.duration ? mark.position / mark.duration : 0;
        const share = !current && coming(e) ? (e.progress ?? 0) : seen;
        return (
          <button
            key={e.key}
            type="button"
            data-row
            data-current={current ? "" : undefined}
            aria-current={current || undefined}
            aria-disabled={!can || undefined}
            onClick={() => can && onPlay(e.key)}
            className={cn(
              PANEL_ROW,
              "gap-3 px-2 py-1.5 aria-disabled:cursor-default aria-disabled:opacity-50",
              current && "bg-foreground/8",
            )}
          >
            <Art src={e.still} radius="sm" className="w-21 shrink-0">
              {share > 0 && (
                <ProgressLine
                  value={share}
                  tone={!current && coming(e) ? "download" : "watch"}
                  over="art"
                  className="absolute inset-x-0 bottom-0 rounded-none"
                />
              )}
            </Art>
            <span className="min-w-0">
              <span className="block truncate font-medium">
                {e.episode}. {e.title ?? msg.untitled()}
              </span>
              <span className="block truncate text-meta text-muted-foreground">
                {current
                  ? msg.now_playing()
                  : (arrival(e) ??
                    [runtime(e.runtimeMin), mark?.watched && msg.state_watched()].filter(Boolean).join(" · "))}
              </span>
            </span>
          </button>
        );
      })}
    </Panel>
  );
};
