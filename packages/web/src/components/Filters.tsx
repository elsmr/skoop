import { ListFilter } from "lucide-react";
import { Button } from "@/components/ui/button";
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
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import {
  activeFilterCount,
  type facets,
  type Filters as F,
  IMDB_MIN,
  isSize,
  language,
  NO_FILTERS,
  RESOLUTIONS,
  RT_MIN,
  RUNTIMES,
  SIZES,
  type Tab,
} from "@/model";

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
          aria-label={`Filters${n ? `, ${n} active` : ""}`}
        >
          <ListFilter aria-hidden className="size-3.5" />
          Filters
          {n > 0 && <span className="tabular-nums">{n}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {flag("active", "Downloading")}
        {flag("following", "Auto-downloading")}
        {flag("noSubs", "Missing subtitles")}
        {flag("playable", "Plays in this browser")}
        <DropdownMenuSeparator />
        {tab !== "movie" && (
          <Sub label="Shows" on={f.status.length > 0 || f.missing || f.complete || f.fresh}>
            {flag("missing", "Missing episodes")}
            {flag("complete", "Complete")}
            {flag("fresh", "New episode this week")}
            <DropdownMenuSeparator />
            {(["continuing", "ended"] as const).map((s) => (
              <DropdownMenuCheckboxItem
                key={s}
                checked={f.status.includes(s)}
                onCheckedChange={() => setF({ ...f, status: toggled(f.status, s) })}
                onSelect={(e) => e.preventDefault()}
              >
                {s === "continuing" ? "Still running" : "Ended"}
              </DropdownMenuCheckboxItem>
            ))}
          </Sub>
        )}
        {tab !== "show" && (
          <Sub label="Movies" on={f.unreleased || f.unrated || f.extras}>
            {flag("unreleased", "Not out yet")}
            {flag("unrated", "Unrated")}
            {flag("extras", "Has extras")}
          </Sub>
        )}
        <Sub label="Year" on={f.years.from !== undefined || f.years.to !== undefined}>
          <div className="flex items-center gap-2 px-2 py-1.5" onKeyDown={(e) => e.stopPropagation()}>
            <Input
              type="number"
              inputMode="numeric"
              placeholder="from"
              aria-label="From year"
              className="h-7 text-xs"
              value={f.years.from ?? ""}
              onChange={(e) => setYear("from", e.target.value)}
            />
            <span className="text-xs text-muted-foreground">–</span>
            <Input
              type="number"
              inputMode="numeric"
              placeholder="to"
              aria-label="To year"
              className="h-7 text-xs"
              value={f.years.to ?? ""}
              onChange={(e) => setYear("to", e.target.value)}
            />
          </div>
        </Sub>
        <Sub label="Rating" on={f.imdb !== undefined || f.rt !== undefined}>
          <DropdownMenuRadioGroup
            value={String(f.imdb ?? "")}
            onValueChange={(v) => setF({ ...f, imdb: v ? Number(v) : undefined })}
          >
            <DropdownMenuRadioItem value="" onSelect={(e) => e.preventDefault()}>
              Any IMDb
            </DropdownMenuRadioItem>
            {IMDB_MIN.map((min) => (
              <DropdownMenuRadioItem key={min} value={String(min)} onSelect={(e) => e.preventDefault()}>
                IMDb {min}+
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuRadioGroup
            value={String(f.rt ?? "")}
            onValueChange={(v) => setF({ ...f, rt: v ? Number(v) : undefined })}
          >
            <DropdownMenuRadioItem value="" onSelect={(e) => e.preventDefault()}>
              Any Rotten Tomatoes
            </DropdownMenuRadioItem>
            {RT_MIN.map((min) => (
              <DropdownMenuRadioItem key={min} value={String(min)} onSelect={(e) => e.preventDefault()}>
                Rotten Tomatoes {min}%+
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </Sub>
        <Sub label="Runtime" on={f.runtime.length > 0}>
          {RUNTIMES.map((r) => (
            <DropdownMenuCheckboxItem
              key={r.id}
              checked={f.runtime.includes(r.id)}
              onCheckedChange={() => setF({ ...f, runtime: toggled(f.runtime, r.id) })}
              onSelect={(e) => e.preventDefault()}
            >
              {r.label}
            </DropdownMenuCheckboxItem>
          ))}
        </Sub>
        {facet.genres.length > 0 && (
          <Sub label="Genre" on={f.genres.length > 0} scroll>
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
          <Sub label="Language" on={f.language !== undefined} scroll>
            <DropdownMenuRadioGroup
              value={f.language ?? ""}
              onValueChange={(v) => setF({ ...f, language: v || undefined })}
            >
              <DropdownMenuRadioItem value="" onSelect={(e) => e.preventDefault()}>
                Any
              </DropdownMenuRadioItem>
              {facet.languages.map((l) => (
                <DropdownMenuRadioItem key={l} value={l} onSelect={(e) => e.preventDefault()}>
                  {language(l) ?? l}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </Sub>
        )}
        <Sub label="Video" on={f.resolution.length > 0 || f.hdr}>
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
        <Sub label="Audio & subtitles" on={f.dolby || f.embeddedSubs}>
          {flag("dolby", "Dolby / DTS audio")}
          {flag("embeddedSubs", "Subtitles only inside the file")}
        </Sub>
        <Sub label="Size" on={f.size !== undefined}>
          <DropdownMenuRadioGroup
            value={f.size ?? ""}
            onValueChange={(v) => setF({ ...f, size: isSize(v) ? v : undefined })}
          >
            <DropdownMenuRadioItem value="" onSelect={(e) => e.preventDefault()}>
              Any
            </DropdownMenuRadioItem>
            {SIZES.map((s) => (
              <DropdownMenuRadioItem key={s.id} value={s.id} onSelect={(e) => e.preventDefault()}>
                {s.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </Sub>
        {n > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setF(NO_FILTERS)}>Clear filters</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
