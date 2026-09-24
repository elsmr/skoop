import { Cast, Play } from "lucide-react";
import { useId } from "react";
import { Logo } from "@/components/Logo";
import { cn } from "@/lib/utils";
import { m as msg } from "@/paraglide/messages";
import type { MediaItem, RatingSource } from "@skoop/contract/wire";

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

// TMDB's app icon: the stacked lockup on its dark blue. The type is a texture at
// 14px; the colours and the pill shapes are what identify it.
export const TmdbMark = ({ className }: MarkProps) => {
  const id = useId();
  return (
    <svg viewBox="0 0 20 20" className={cn("h-4 w-auto", className)} aria-hidden>
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" y1="66.7" x2="185.04" y2="66.7">
          <stop offset="0" stopColor="#90cea1" />
          <stop offset="0.56" stopColor="#3cbec9" />
          <stop offset="1" stopColor="#00b3e5" />
        </linearGradient>
      </defs>
      <rect width="20" height="20" rx="4" fill="#0d253f" />
      <g transform="translate(3 4.95) scale(0.0757)">
        <path
          fill={`url(#${id})`}
          d="M51.06,66.7h0A17.67,17.67,0,0,1,68.73,49h-.1A17.67,17.67,0,0,1,86.3,66.7h0A17.67,17.67,0,0,1,68.63,84.37h.1A17.67,17.67,0,0,1,51.06,66.7Zm82.67-31.33h32.9A17.67,17.67,0,0,0,184.3,17.7h0A17.67,17.67,0,0,0,166.63,0h-32.9A17.67,17.67,0,0,0,116.06,17.7h0A17.67,17.67,0,0,0,133.73,35.37Zm-113,98h63.9A17.67,17.67,0,0,0,102.3,115.7h0A17.67,17.67,0,0,0,84.63,98H20.73A17.67,17.67,0,0,0,3.06,115.7h0A17.67,17.67,0,0,0,20.73,133.37Zm83.92-49h6.25L125.5,49h-8.35l-8.9,23.2h-.1L99.4,49H90.5Zm32.45,0h7.8V49h-7.8Zm22.2,0h24.95V77.2H167.1V70h15.35V62.8H167.1V56.2h16.25V49h-24ZM10.1,35.4h7.8V6.9H28V0H0V6.9H10.1ZM39,35.4h7.8V20.1H61.9V35.4h7.8V0H61.9V13.2H46.75V0H39Zm41.25,0h25V28.2H88V21h15.35V13.8H88V7.2h16.25V0h-24Zm-79,49H9V57.25h.1l9,27.15H24l9.3-27.15h.1V84.4h7.8V49H29.45l-8.2,23.1h-.1L13,49H1.2Zm112.09,49H126a24.59,24.59,0,0,0,7.56-1.15,19.52,19.52,0,0,0,6.35-3.37,16.37,16.37,0,0,0,4.37-5.5A16.91,16.91,0,0,0,146,115.8a18.5,18.5,0,0,0-1.68-8.25,15.1,15.1,0,0,0-4.52-5.53A18.55,18.55,0,0,0,133.07,99,33.54,33.54,0,0,0,125,98H113.29Zm7.81-28.2h4.6a17.43,17.43,0,0,1,4.67.62,11.68,11.68,0,0,1,3.88,1.88,9,9,0,0,1,2.62,3.18,9.87,9.87,0,0,1,1,4.52,11.92,11.92,0,0,1-1,5.08,8.69,8.69,0,0,1-2.67,3.34,10.87,10.87,0,0,1-4,1.83,21.57,21.57,0,0,1-5,.55H121.1Zm36.14,28.2h14.5a23.11,23.11,0,0,0,4.73-.5,13.38,13.38,0,0,0,4.27-1.65,9.42,9.42,0,0,0,3.1-3,8.52,8.52,0,0,0,1.2-4.68,9.16,9.16,0,0,0-.55-3.2,7.79,7.79,0,0,0-1.57-2.62,8.38,8.38,0,0,0-2.45-1.85,10,10,0,0,0-3.18-1v-.1a9.28,9.28,0,0,0,4.43-2.82,7.42,7.42,0,0,0,1.67-5,8.34,8.34,0,0,0-1.15-4.65,7.88,7.88,0,0,0-3-2.73,12.9,12.9,0,0,0-4.17-1.3,34.42,34.42,0,0,0-4.63-.32h-13.2Zm7.8-28.8h5.3a10.79,10.79,0,0,1,1.85.17,5.77,5.77,0,0,1,1.7.58,3.33,3.33,0,0,1,1.23,1.13,3.22,3.22,0,0,1,.47,1.82,3.63,3.63,0,0,1-.42,1.8,3.34,3.34,0,0,1-1.13,1.2,4.78,4.78,0,0,1-1.57.65,8.16,8.16,0,0,1-1.78.2H165Zm0,14.15h5.9a15.12,15.12,0,0,1,2.05.15,7.83,7.83,0,0,1,2,.55,4,4,0,0,1,1.58,1.17,3.13,3.13,0,0,1,.62,2,3.71,3.71,0,0,1-.47,1.95,4,4,0,0,1-1.23,1.3,4.78,4.78,0,0,1-1.67.7,8.91,8.91,0,0,1-1.83.2h-7Z"
        />
      </g>
    </svg>
  );
};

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
    aria-label={value ? msg.opens_in_new_tab_value({ label, value }) : msg.opens_in_new_tab({ label })}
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
          // oxlint-disable-next-line skoop/no-jsx-literals -- a name
          label="Rotten Tomatoes"
          value={`${r.rottenTomatoes}%`}
        >
          <RtMark score={r.rottenTomatoes} />
        </MarkLink>
      )}
      {shows(show, "tmdb") && item.ids.tmdb !== undefined && (
        <MarkLink
          href={`https://www.themoviedb.org/${item.kind === "series" ? "tv" : "movie"}/${item.ids.tmdb}`}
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
