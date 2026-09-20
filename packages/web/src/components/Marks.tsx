import { Cast, Play } from "lucide-react";
import { useId } from "react";
import { Logo } from "@/components/Logo";
import { cn } from "@/lib/utils";
import type { MediaItem, RatingSource } from "@skoop/api";

// Small provider and format marks. Drawn here rather than shipped as brand
// files: a badge shape with the wordmark reads as the service at 16px and
// keeps the bundle free of third-party assets.
type MarkProps = { className?: string };

// The square badge IMDb uses as its app icon; reads at 12px where the wordmark does not.
export const ImdbSquare = ({ className }: MarkProps) => (
  <svg viewBox="0 0 20 20" className={cn("h-4 w-auto", className)} aria-hidden>
    <rect width="20" height="20" rx="4" fill="#F5C518" />
    <text
      x="10"
      y="13.2"
      textAnchor="middle"
      fontFamily="Impact, 'Arial Black', sans-serif"
      fontWeight="700"
      fontSize="7.5"
      fill="#000"
    >
      IMDb
    </text>
  </svg>
);

export const TmdbMark = ({ className }: MarkProps) => (
  <svg viewBox="0 0 44 20" className={cn("h-4 w-auto", className)} aria-hidden>
    <defs>
      <linearGradient id="tmdb" x1="0" x2="1">
        <stop offset="0" stopColor="#90CEA1" />
        <stop offset="1" stopColor="#01B4E4" />
      </linearGradient>
    </defs>
    <rect width="44" height="20" rx="10" fill="url(#tmdb)" />
    <text
      x="22"
      y="14"
      textAnchor="middle"
      fontFamily="system-ui, sans-serif"
      fontWeight="800"
      fontSize="10"
      fill="#0d253f"
    >
      TMDB
    </text>
  </svg>
);

// Rotten Tomatoes' own convention: a ripe tomato from 60% up, a green splat below.
export const RtMark = ({ className, score }: MarkProps & { score?: number }) =>
  score !== undefined && score < 60 ? (
    <svg viewBox="0 0 20 20" className={cn("h-4 w-auto", className)} aria-hidden>
      <path
        d="M10 2.5c1.6 0 2.4 1.4 3.6 1.6 1.4.2 3.2-.6 3.6.9.4 1.4-1.2 2-1.1 3.4.1 1.3 2.2 2 1.5 3.4-.7 1.3-2.4.4-3.4 1.3-1 .9-.6 3-2.1 3.3-1.5.3-2-1.6-3.3-1.8-1.3-.2-2.8 1.3-3.8.2-1-1 .5-2.3.2-3.6C4.9 10 2.9 9.6 3 8.2c.1-1.4 2.2-1.1 3-2.2.8-1.1.1-3.1 1.6-3.5.8-.2 1.4.6 2.4 0Z"
        fill="#0AC855"
      />
      <circle cx="8.5" cy="9.5" r="1.1" fill="#0a7a36" />
      <circle cx="12.2" cy="11.8" r="0.9" fill="#0a7a36" />
    </svg>
  ) : (
    <svg viewBox="0 0 20 20" className={cn("h-4 w-auto", className)} aria-hidden>
      <circle cx="10" cy="11" r="8" fill="#FA320A" />
      <path d="M10 3c1-1.5 3-1.8 4.5-1.2-1.2.3-2.2 1-2.8 2.1C10.9 3.4 10.4 3.1 10 3Z" fill="#00912D" />
      <path d="M10 3c-1.2-.4-2.6 0-3.6.9 1.3-.2 2.5.2 3.3 1" fill="#00912D" />
    </svg>
  );

type LinkProps = { href: string; label: string; children: React.ReactNode; value?: string; className?: string };

// A mark plus an optional value (a rating), as one link.
export const MarkLink = ({ href, label, children, value, className }: LinkProps) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer"
    aria-label={value ? `${label}: ${value}, opens in a new tab` : `${label}, opens in a new tab`}
    className={cn(
      "inline-flex items-center gap-1.5 rounded-md outline-none transition-opacity hover:opacity-80 focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
      className,
    )}
  >
    {children}
    {value && <span className="text-xs font-medium tabular-nums text-foreground">{value}</span>}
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
        <MarkLink href={`https://www.imdb.com/title/${item.imdbId}/`} label="IMDb" value={r?.imdb?.toFixed(1)}>
          <ImdbSquare />
        </MarkLink>
      )}
      {shows(show, "rottenTomatoes") && r?.rottenTomatoes !== undefined && (
        <MarkLink
          href={`https://www.rottentomatoes.com/search?search=${encodeURIComponent(item.title)}`}
          label="Rotten Tomatoes"
          value={`${r.rottenTomatoes}%`}
        >
          <RtMark score={r.rottenTomatoes} />
        </MarkLink>
      )}
      {shows(show, "tmdb") && item.ids.tmdb !== undefined && (
        <MarkLink
          href={`https://www.themoviedb.org/${item.kind === "show" ? "tv" : "movie"}/${item.ids.tmdb}`}
          label="TMDB"
          value={r?.tmdb?.toFixed(1)}
        >
          <TmdbMark />
        </MarkLink>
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
          <stop offset="0" stopColor="#AA5CC3" />
          <stop offset="1" stopColor="#00A4DC" />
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
    <polygon fill="#EBAF00" points="0,0 14.2,0 27.9,20.4 14.2,40.7 0,40.7 13.8,20.4" />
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
