import { ListFilter } from "lucide-react";
import { Button } from "@/shared/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu";
import { Input } from "@/shared/ui/input";
import { cn } from "@/shared/utils";
import { m as msg } from "@/paraglide/messages";
import {
  activeFilterCount,
  type facets,
  type Filters as F,
  IMDB_MIN,
  isSize,
  NO_FILTERS,
  RESOLUTIONS,
  RT_MIN,
  RUNTIMES,
  SIZES,
  type Tab,
} from "@/library/filters";
import { language } from "@/shared/languages";

type Flag = { [K in keyof F]-?: F[K] extends boolean ? K : never }[keyof F];
type Props = { tab: Tab; f: F; setF: (f: F) => void; facet: ReturnType<typeof facets> };

// A boolean filter as a menu row.
const Check = ({ k, label, f, setF }: { k: Flag; label: string; f: F; setF: (f: F) => void }) => (
  <DropdownMenuCheckboxItem
    checked={f[k]}
    onCheckedChange={() => setF({ ...f, [k]: !f[k] })}
    onSelect={(e) => e.preventDefault()}
  >
    {label}
  </DropdownMenuCheckboxItem>
);

// A group of filters behind a submenu, marked when any of them is set.
const Sub = ({
  label,
  on,
  scroll,
  children,
}: {
  label: string;
  on: boolean;
  scroll?: boolean;
  children: React.ReactNode;
}) => (
  <DropdownMenuSub>
    <DropdownMenuSubTrigger inset className={cn("relative", on && "font-medium")}>
      {on && <span aria-hidden className="absolute left-3 size-1.5 rounded-full bg-ring" />}
      {label}
    </DropdownMenuSubTrigger>
    <DropdownMenuSubContent className={cn("min-w-48", scroll && "max-h-80 overflow-y-auto")}>
      {children}
    </DropdownMenuSubContent>
  </DropdownMenuSub>
);

const toggled = <T,>(xs: T[], v: T) => (xs.includes(v) ? xs.filter((x) => x !== v) : [...xs, v]);

export const FiltersMenu = ({ tab, f, setF, facet }: Props) => {
  const n = activeFilterCount(f);
  const flag = (k: Flag, label: string) => <Check k={k} label={label} f={f} setF={setF} />;
  const setYear = (k: "from" | "to", raw: string) => {
    const y = Number(raw);
    setF({ ...f, years: { ...f.years, [k]: raw && Number.isInteger(y) && y >= 1880 && y <= 2100 ? y : undefined } });
  };
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          className={cn("h-8 gap-1.5 text-xs font-normal text-muted-foreground", n > 0 && "text-foreground")}
          aria-label={n ? msg.filters_active({ count: n }) : msg.filters()}
        >
          <ListFilter aria-hidden className="size-3.5" />
          {msg.filters()}
          {n > 0 && <span className="tabular-nums">{n}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {flag("active", msg.downloading())}
        {flag("following", msg.filter_auto_downloading())}
        {flag("noSubs", msg.missing_subtitles())}
        {flag("playable", msg.plays_in_this_browser())}
        <DropdownMenuSeparator />
        {tab !== "movie" && (
          <Sub label={msg.series()} on={f.status.length > 0 || f.missing || f.complete || f.fresh}>
            {flag("missing", msg.missing_episodes())}
            {flag("complete", msg.complete())}
            {flag("fresh", msg.new_episode_this_week())}
            <DropdownMenuSeparator />
            {(["continuing", "ended"] as const).map((s) => (
              <DropdownMenuCheckboxItem
                key={s}
                checked={f.status.includes(s)}
                onCheckedChange={() => setF({ ...f, status: toggled(f.status, s) })}
                onSelect={(e) => e.preventDefault()}
              >
                {s === "continuing" ? msg.still_running() : msg.ended()}
              </DropdownMenuCheckboxItem>
            ))}
          </Sub>
        )}
        {tab !== "series" && (
          <Sub label={msg.movies()} on={f.unreleased || f.unrated || f.extras}>
            {flag("unreleased", msg.not_out_yet_short())}
            {flag("unrated", msg.unrated())}
            {flag("extras", msg.has_extras())}
          </Sub>
        )}
        <Sub label={msg.year()} on={f.years.from !== undefined || f.years.to !== undefined}>
          <div className="flex items-center gap-2 px-2 py-1.5" onKeyDown={(e) => e.stopPropagation()}>
            <Input
              type="number"
              inputMode="numeric"
              placeholder={msg.year_from()}
              aria-label={msg.from_year()}
              size="sm"
              value={f.years.from ?? ""}
              onChange={(e) => setYear("from", e.target.value)}
            />
            <span className="text-xs text-muted-foreground">–</span>
            <Input
              type="number"
              inputMode="numeric"
              placeholder={msg.year_to()}
              aria-label={msg.to_year()}
              size="sm"
              value={f.years.to ?? ""}
              onChange={(e) => setYear("to", e.target.value)}
            />
          </div>
        </Sub>
        <Sub label={msg.rating()} on={f.imdb !== undefined || f.rt !== undefined}>
          <DropdownMenuRadioGroup
            value={String(f.imdb ?? "")}
            onValueChange={(v) => setF({ ...f, imdb: v ? Number(v) : undefined })}
          >
            <DropdownMenuRadioItem value="" onSelect={(e) => e.preventDefault()}>
              {msg.any_imdb()}
            </DropdownMenuRadioItem>
            {IMDB_MIN.map((min) => (
              <DropdownMenuRadioItem key={min} value={String(min)} onSelect={(e) => e.preventDefault()}>
                {msg.imdb_min({ min })}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup
            value={String(f.rt ?? "")}
            onValueChange={(v) => setF({ ...f, rt: v ? Number(v) : undefined })}
          >
            <DropdownMenuRadioItem value="" onSelect={(e) => e.preventDefault()}>
              {msg.any_rt()}
            </DropdownMenuRadioItem>
            {RT_MIN.map((min) => (
              <DropdownMenuRadioItem key={min} value={String(min)} onSelect={(e) => e.preventDefault()}>
                {msg.rt_min({ min })}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </Sub>
        <Sub label={msg.runtime()} on={f.runtime.length > 0}>
          {RUNTIMES.map((r) => (
            <DropdownMenuCheckboxItem
              key={r.id}
              checked={f.runtime.includes(r.id)}
              onCheckedChange={() => setF({ ...f, runtime: toggled(f.runtime, r.id) })}
              onSelect={(e) => e.preventDefault()}
            >
              {r.label()}
            </DropdownMenuCheckboxItem>
          ))}
        </Sub>
        {facet.genres.length > 0 && (
          <Sub label={msg.genre()} on={f.genres.length > 0} scroll>
            {facet.genres.map((g) => (
              <DropdownMenuCheckboxItem
                key={g}
                checked={f.genres.includes(g)}
                onCheckedChange={() => setF({ ...f, genres: toggled(f.genres, g) })}
                onSelect={(e) => e.preventDefault()}
              >
                {g}
              </DropdownMenuCheckboxItem>
            ))}
          </Sub>
        )}
        {facet.languages.length > 1 && (
          <Sub label={msg.language()} on={f.language !== undefined} scroll>
            <DropdownMenuRadioGroup
              value={f.language ?? ""}
              onValueChange={(v) => setF({ ...f, language: v || undefined })}
            >
              <DropdownMenuRadioItem value="" onSelect={(e) => e.preventDefault()}>
                {msg.any()}
              </DropdownMenuRadioItem>
              {facet.languages.map((l) => (
                <DropdownMenuRadioItem key={l} value={l} onSelect={(e) => e.preventDefault()}>
                  {language(l) ?? l}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </Sub>
        )}
        <Sub label={msg.video()} on={f.resolution.length > 0 || f.hdr}>
          {RESOLUTIONS.map((r) => (
            <DropdownMenuCheckboxItem
              key={r.id}
              checked={f.resolution.includes(r.id)}
              onCheckedChange={() => setF({ ...f, resolution: toggled(f.resolution, r.id) })}
              onSelect={(e) => e.preventDefault()}
            >
              {r.label}
            </DropdownMenuCheckboxItem>
          ))}
          <DropdownMenuSeparator />
          {flag("hdr", "HDR")}
        </Sub>
        <Sub label={msg.audio_and_subtitles()} on={f.dolby || f.embeddedSubs}>
          {flag("dolby", msg.dolby_dts_audio())}
          {flag("embeddedSubs", msg.subtitles_only_inside_file())}
        </Sub>
        <Sub label={msg.size()} on={f.size !== undefined}>
          <DropdownMenuRadioGroup
            value={f.size ?? ""}
            onValueChange={(v) => setF({ ...f, size: isSize(v) ? v : undefined })}
          >
            <DropdownMenuRadioItem value="" onSelect={(e) => e.preventDefault()}>
              {msg.any()}
            </DropdownMenuRadioItem>
            {SIZES.map((s) => (
              <DropdownMenuRadioItem key={s.id} value={s.id} onSelect={(e) => e.preventDefault()}>
                {s.label()}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </Sub>
        {n > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setF(NO_FILTERS)}>{msg.clear_filters()}</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
