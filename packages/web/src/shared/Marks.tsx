import { Cast, Play } from "lucide-react";
import { useId } from "react";
import { Logo } from "@/shared/Logo";
import { Rating, RatingMark, cn } from "@skoop/ui";
import { m as msg } from "@/paraglide/messages";
import type { MediaItem, RatingSource } from "@skoop/contract";

// Player marks. Drawn here rather than shipped as brand files, which keeps the
// bundle free of third-party assets.
type LinkProps = { href: string; label: string; source: RatingSource; value?: string; score?: number };

// A service's mark plus an optional value (a rating), as one link.
const MarkLink = ({ href, label, source, value, score }: LinkProps) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer"
    aria-label={value ? msg.opens_in_new_tab_value({ label, value }) : msg.opens_in_new_tab({ label })}
    className="inline-flex rounded-md text-meta text-foreground outline-none transition-opacity hover:opacity-80 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
  >
    {value ? <Rating source={source} value={value} score={score} /> : <RatingMark source={source} className="h-4" />}
  </a>
);

export const RATING_SOURCES: RatingSource[] = ["imdb", "rottenTomatoes", "tmdb"];

// The user's pick of rating sources; unset shows every one.
export const shows = (show: RatingSource[] | undefined, s: RatingSource) => show === undefined || show.includes(s);

// A poster has room for two: the first of the user's picks the title has a score for.
export const onPoster = (show: RatingSource[] | undefined, r: MediaItem["ratings"]) =>
  (show ?? RATING_SOURCES).filter((s) => r?.[s] !== undefined).slice(0, 2);

type RatingsProps = { item: MediaItem; show?: RatingSource[]; className?: string };

// IMDb and TMDB link to the title; Rotten Tomatoes has no id in any
// provider we use, so it links to their search.
export const Ratings = ({ item, show, className }: RatingsProps) => {
  const r = item.ratings;
  return (
    <span className={cn("flex flex-wrap items-center gap-3", className)}>
      {shows(show, "imdb") && (
        <MarkLink
          href={`https://www.imdb.com/title/${item.imdbId}/`}
          label="IMDb"
          source="imdb"
          value={r?.imdb?.toFixed(1)}
        />
      )}
      {shows(show, "rottenTomatoes") && r?.rottenTomatoes !== undefined && (
        <MarkLink
          href={`https://www.rottentomatoes.com/search?search=${encodeURIComponent(item.title)}`}
          // oxlint-disable-next-line skoop/no-jsx-literals -- a name
          label="Rotten Tomatoes"
          source="rottenTomatoes"
          value={`${r.rottenTomatoes}%`}
          score={r.rottenTomatoes}
        />
      )}
      {shows(show, "tmdb") && item.ids.tmdb !== undefined && (
        <MarkLink
          href={`https://www.themoviedb.org/${item.kind === "series" ? "tv" : "movie"}/${item.ids.tmdb}`}
          label="TMDB"
          source="tmdb"
          value={r?.tmdb?.toFixed(1)}
        />
      )}
    </span>
  );
};

// Official marks (jellyfin-ux branding/SVG/icon-transparent.svg; the chevron
// from Plex's 2022 logo), sized like the lucide icons beside them.
export const Jellyfin = () => {
  const id = useId();
  return (
    <svg aria-hidden viewBox="0 0 512 512" className="size-4">
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" x1="110.25" y1="213.3" x2="496.14" y2="436.09">
          <stop offset="0" stopColor="#AA5CC3" /* token-exempt: Jellyfin's brand colour */ />
          <stop offset="1" stopColor="#00A4DC" /* token-exempt: Jellyfin's brand colour */ />
        </linearGradient>
      </defs>
      <g fill={`url(#${id})`}>
        <path d="M256,201.6c-20.4,0-86.2,119.3-76.2,139.4s142.5,19.9,152.4,0S276.5,201.6,256,201.6z" />
        <path d="M256,23.3c-61.6,0-259.8,359.4-229.6,420.1s429.3,60,459.2,0S317.6,23.3,256,23.3z M406.5,390.8c-19.6,39.3-281.1,39.8-300.9,0s110.1-275.3,150.4-275.3S426.1,351.4,406.5,390.8z" />
      </g>
    </svg>
  );
};
export const Plex = () => (
  <svg aria-hidden viewBox="-6.4 0 40.7 40.7" className="size-4">
    <polygon
      points="0,0 14.2,0 27.9,20.4 14.2,40.7 0,40.7 13.8,20.4"
      fill="#EBAF00" /* token-exempt: Plex's brand colour */
    />
  </svg>
);
export const PlayIcon = ({ id }: { id: string }) =>
  id === "builtin" ? (
    <Logo aria-hidden className="size-4" />
  ) : id.startsWith("cast:") ? (
    <Cast className="size-4" />
  ) : id === "jellyfin" ? (
    <Jellyfin />
  ) : id === "plex" ? (
    <Plex />
  ) : (
    <Play className="size-4" />
  );
