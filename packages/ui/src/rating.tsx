import { type ComponentProps, type ReactNode, useId } from "react";
import { cn } from "./utils";

type MarkProps = { className?: string };

// Drawn here rather than shipped as brand files: a badge shape with the
// wordmark reads as the service at 16px and keeps the bundle free of
// third-party assets.

// The square badge IMDb uses as its app icon; reads at 12px where the wordmark does not.
const ImdbSquare = ({ className }: MarkProps) => (
  <svg viewBox="0 0 20 20" className={cn("h-4 w-auto", className)} aria-hidden>
    <rect width="20" height="20" rx="4" fill="#F5C518" /* token-exempt: IMDb's brand colour */ />
    <text
      x="10"
      y="13.2"
      textAnchor="middle"
      fontFamily="Impact, 'Arial Black', sans-serif"
      fontWeight="700"
      fontSize="7.5"
      fill="#000" /* token-exempt: IMDb's brand colour */
    >
      IMDb
    </text>
  </svg>
);

// TMDB's app icon: the stacked lockup on its dark blue. The type is a texture at
// 14px; the colours and the pill shapes are what identify it.
const TmdbMark = ({ className }: MarkProps) => {
  const id = useId();
  return (
    <svg viewBox="0 0 20 20" className={cn("h-4 w-auto", className)} aria-hidden>
      <defs>
        <linearGradient id={id} gradientUnits="userSpaceOnUse" y1="66.7" x2="185.04" y2="66.7">
          <stop offset="0" stopColor="#90cea1" /* token-exempt: TMDB's brand colour */ />
          <stop offset="0.56" stopColor="#3cbec9" /* token-exempt: TMDB's brand colour */ />
          <stop offset="1" stopColor="#00b3e5" /* token-exempt: TMDB's brand colour */ />
        </linearGradient>
      </defs>
      <rect width="20" height="20" rx="4" fill="#0d253f" /* token-exempt: TMDB's brand colour */ />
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
const RtMark = ({ className, score }: MarkProps & { score?: number }) =>
  score !== undefined && score < 60 ? (
    <svg viewBox="0 0 20 20" className={cn("h-4 w-auto", className)} aria-hidden>
      <path
        d="M10 2.5c1.6 0 2.4 1.4 3.6 1.6 1.4.2 3.2-.6 3.6.9.4 1.4-1.2 2-1.1 3.4.1 1.3 2.2 2 1.5 3.4-.7 1.3-2.4.4-3.4 1.3-1 .9-.6 3-2.1 3.3-1.5.3-2-1.6-3.3-1.8-1.3-.2-2.8 1.3-3.8.2-1-1 .5-2.3.2-3.6C4.9 10 2.9 9.6 3 8.2c.1-1.4 2.2-1.1 3-2.2.8-1.1.1-3.1 1.6-3.5.8-.2 1.4.6 2.4 0Z"
        fill="#0AC855" /* token-exempt: Rotten Tomatoes's brand colour */
      />
      <circle cx="8.5" cy="9.5" r="1.1" fill="#0a7a36" /* token-exempt: Rotten Tomatoes's brand colour */ />
      <circle cx="12.2" cy="11.8" r="0.9" fill="#0a7a36" /* token-exempt: Rotten Tomatoes's brand colour */ />
    </svg>
  ) : (
    <svg viewBox="0 0 20 20" className={cn("h-4 w-auto", className)} aria-hidden>
      <circle cx="10" cy="11" r="8" fill="#FA320A" /* token-exempt: Rotten Tomatoes's brand colour */ />
      <path
        d="M10 3c1-1.5 3-1.8 4.5-1.2-1.2.3-2.2 1-2.8 2.1C10.9 3.4 10.4 3.1 10 3Z"
        fill="#00912D" /* token-exempt: Rotten Tomatoes's brand colour */
      />
      <path
        d="M10 3c-1.2-.4-2.6 0-3.6.9 1.3-.2 2.5.2 3.3 1"
        fill="#00912D" /* token-exempt: Rotten Tomatoes's brand colour */
      />
    </svg>
  );

type RatingSource = "imdb" | "rottenTomatoes" | "tmdb";

const NAME: Record<RatingSource, string> = { imdb: "IMDb", rottenTomatoes: "Rotten Tomatoes", tmdb: "TMDB" };

// A rating service's mark on its own, decorative. `score` picks Rotten Tomatoes' tomato or splat.
function RatingMark({ source, score, className }: { source: RatingSource; score?: number; className?: string }) {
  if (source === "imdb") return <ImdbSquare className={className} />;
  if (source === "tmdb") return <TmdbMark className={className} />;
  return <RtMark score={score} className={className} />;
}

// A score as the service shows it: its mark, then the value ("7.4", "92%").
// The service's name is read out before the value.
function Rating({
  source,
  value,
  score,
  className,
  ...props
}: Omit<ComponentProps<"span">, "children"> & { source: RatingSource; value: ReactNode; score?: number }) {
  return (
    <span
      data-slot="rating"
      className={cn("inline-flex items-center gap-1 font-medium tabular-nums [&>svg]:h-[1.1em]", className)}
      {...props}
    >
      <RatingMark source={source} score={score} />
      <span className="sr-only">{NAME[source]}</span>
      {value}
    </span>
  );
}

export { Rating, RatingMark, type RatingSource };
