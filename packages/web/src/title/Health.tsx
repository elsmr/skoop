import { ChevronDown } from "lucide-react";
import { type Status, StatusIcon } from "@/shared/ui/status";
import { cap, list, percent } from "@/shared/format";
import { language } from "@/shared/languages";
import { m as msg } from "@/paraglide/messages";
import { uniq } from "@/player/labels";
import type { Indexing, MediaItem, Pending, SubsSummary, MediaFile } from "@skoop/contract";

// Where the copy on disk stands, in the viewer's words: one line per thing
// the daemon prepares. Only enrichers the daemon runs get a line, so a setup
// without previews is not told it lacks them. Only "Play in the browser" is
// essential; the rest are extras and only count as busy while a row is queued.
export type Line = {
  label: string;
  status: Status;
  detail: string;
  tip?: string;
  essential?: boolean;
};
export const health = (o: {
  item?: MediaItem;
  files: MediaFile[];
  indexing: Indexing[];
  pending: Pending[];
  enrichers: Set<string>;
  wanted: string[];
  subs?: SubsSummary;
}): Line[] => {
  const n = o.files.length;
  const of = (k: number) => (n === 1 ? undefined : msg.k_of_n({ k, n }));
  const queued = (enricher: string) => o.pending.filter((p) => p.enricher === enricher).length;
  const indexed = o.files.filter((f) => f.indexed).length;
  const waiting = o.files.filter((f) => f.downloading && !f.downloading.ready).length;
  const failed = o.indexing.filter((i) => i.state === "failed");
  const pending = o.indexing.filter((i) => i.state === "pending");
  const ratio = pending.map((p) => p.ratio).find((r) => r !== undefined);
  const previews = o.files.filter((f) => f.trickplay).length;
  const skipped = o.files.filter((f) => f.skips.length > 0).length;
  const kinds = uniq(o.files.flatMap((f) => f.skips.map((s) => s.kind)));
  const tracks = o.files.flatMap((f) => f.subtitles);
  const langs = uniq(tracks.map((t) => language(t.lang) ?? t.title));
  const missing = o.wanted.map(language).filter((l): l is string => l !== undefined && !langs.includes(l));
  const timed = tracks.filter((t) => t.timing).length;
  const gaps = o.item
    ? uniq([
        o.item.poster ? undefined : msg.gap_poster(),
        o.item.overview ? undefined : msg.gap_description(),
        o.item.cast?.length ? undefined : msg.gap_cast(),
      ])
    : [];
  return [
    {
      label: msg.play_in_browser(),
      essential: true,
      ...(failed.length
        ? {
            status: "bad" as const,
            detail:
              failed.length === n
                ? msg.not_prepared_use_another()
                : msg.k_of_n_not_prepared_use_another({ k: failed.length, n }),
            tip: uniq(failed.map((f) => f.error)).join("\n"),
          }
        : waiting
          ? { status: "busy" as const, detail: uniq([msg.waiting_for_download(), of(n - waiting)]).join(" · ") }
          : indexed === n
            ? { status: "ok" as const, detail: msg.ready() }
            : {
                status: "busy" as const,
                detail: uniq([msg.preparing(), ratio !== undefined ? percent(ratio) : of(indexed)]).join(" · "),
              }),
    },
    ...(o.enrichers.has("trickplay")
      ? [
          {
            label: msg.preview_thumbnails(),
            ...(previews === n
              ? { status: "ok" as const, detail: msg.ready() }
              : queued("trickplay")
                ? {
                    status: "busy" as const,
                    detail: uniq([msg.preparing(), of(previews)]).join(" · "),
                  }
                : {
                    status: "off" as const,
                    detail: uniq([msg.not_prepared(), of(previews)]).join(" · "),
                  }),
          },
        ]
      : []),
    ...(o.enrichers.has("skips")
      ? [
          {
            label: msg.skip_intro_credits(),
            ...(skipped === 0
              ? queued("skips")
                ? { status: "busy" as const, detail: msg.looking() }
                : { status: "off" as const, detail: msg.none_found() }
              : {
                  status: "ok" as const,
                  detail: uniq([
                    kinds.includes("intro") && kinds.includes("credits")
                      ? msg.intro_and_credits()
                      : kinds[0] === "intro"
                        ? msg.intro()
                        : msg.credits(),
                    of(skipped),
                  ]).join(" · "),
                }),
          },
        ]
      : []),
    {
      label: msg.subtitles(),
      ...(langs.length === 0
        ? o.subs?.pending
          ? { status: "busy" as const, detail: msg.looking() }
          : {
              status: "off" as const,
              detail: o.wanted.length ? msg.none_found() : msg.none(),
            }
        : {
            status: o.subs?.pending ? ("busy" as const) : ("ok" as const),
            detail: uniq([
              list(langs),
              o.subs?.pending
                ? missing.length
                  ? msg.looking_for({ list: list(missing) })
                  : msg.looking_for_more()
                : undefined,
              !o.subs?.pending && o.subs?.failed && missing.length
                ? msg.no_langs_found({ list: list(missing) })
                : undefined,
            ]).join(" · "),
          }),
    },
    ...(o.enrichers.has("subtitle_timing") && tracks.length
      ? [
          {
            label: msg.subtitle_timing(),
            ...(timed === tracks.length
              ? {
                  status: "ok" as const,
                  detail: msg.checked_against_dialogue(),
                }
              : {
                  status: queued("subtitle_timing") ? ("busy" as const) : ("off" as const),
                  detail: timed ? msg.k_of_n_checked({ k: timed, n: tracks.length }) : msg.not_checked(),
                }),
          },
        ]
      : []),
    {
      label: msg.details(),
      ...(!o.item
        ? { status: "busy" as const, detail: msg.looking_up() }
        : gaps.length
          ? { status: "off" as const, detail: msg.no_x_yet({ list: list(gaps) }) }
          : {
              status: "ok" as const,
              detail: msg.poster_description_cast(),
            }),
    },
  ];
};

export const Health = ({ lines }: { lines: Line[] }) => {
  const bad = lines.filter((l) => l.status === "bad").length;
  const busy = lines.filter((l) => l.status === "busy");
  const essential = busy.some((l) => l.essential);
  const overall: Status = bad ? "bad" : essential ? "busy" : "ok";
  const summary = bad
    ? msg.problems({ count: bad })
    : essential
      ? msg.getting_ready_to_play()
      : busy.length
        ? msg.ready_to_play_in_progress({ list: cap(list(busy.map((l) => l.label.toLowerCase()))) })
        : msg.ready_to_play();
  return (
    <details className="group border-t pt-3">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-xs text-muted-foreground select-none [&::-webkit-details-marker]:hidden">
        <StatusIcon status={overall} className="size-3.5" />
        <span>{msg.playback_features()}</span>
        <span className="truncate">· {summary}</span>
        <ChevronDown className="ml-auto size-3.5 shrink-0 transition-transform group-open:rotate-180" />
      </summary>
      <ul className="grid gap-x-8 gap-y-3 pt-4 sm:grid-cols-2">
        {lines.map((l) => (
          <li key={l.label} className="flex items-start gap-2.5 text-sm" title={l.tip}>
            <StatusIcon status={l.status} className="mt-0.5" />
            <span className="min-w-0">
              <span className="block">{l.label}</span>
              <span className="block text-xs text-muted-foreground">{l.detail}</span>
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
};
