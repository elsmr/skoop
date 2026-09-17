import * as m from "motion/react-m";
import { useState } from "react";
import { withToken } from "@/auth";
import { cn } from "@/lib/utils";
import { hues } from "@/model";

type Props = {
  imdbId: string;
  title: string;
  src?: string;
  pending?: boolean;
  dim?: boolean;
  className?: string;
  // Shared between the card and the title page so the poster travels between them.
  layoutId?: string;
  // Above the fold on first paint: fetch now, ahead of the rest.
  eager?: boolean;
};

export const posterId = (imdbId: string) => `poster-${imdbId}`;
export const POSTER_SPRING = { type: "spring", stiffness: 420, damping: 42, mass: 0.9 } as const;

// Three layers: a generated gradient with the title (always), a shimmer
// while the daemon is still looking the title up, and the real poster
// fading in over both once it has loaded.
export const Poster = ({ imdbId, title, src, pending, dim, className, layoutId, eager }: Props) => {
  const [loaded, setLoaded] = useState(false);
  const [h1, h2] = hues(imdbId);
  return (
    <m.div
      layoutId={layoutId}
      transition={POSTER_SPRING}
      className={cn(
        "relative aspect-[2/3] w-full overflow-hidden rounded-lg bg-muted ring-offset-2 ring-offset-background transition-shadow group-focus-visible:ring-1 group-focus-visible:ring-ring",
        className,
      )}
      style={{
        backgroundImage: `linear-gradient(160deg, oklch(0.35 0.06 ${h1}), oklch(0.18 0.04 ${h2}))`,
      }}
    >
      {pending ? (
        <div className="shimmer absolute inset-0 bg-transparent" />
      ) : loaded ? null : (
        <div aria-hidden className="absolute inset-0 flex items-end p-3">
          <span className="line-clamp-4 text-balance font-semibold leading-tight text-white/80 [font-size:clamp(0.75rem,1.4vw,1rem)]">
            {title}
          </span>
        </div>
      )}
      {src && (
        <m.img
          src={withToken(src)}
          alt=""
          loading={eager ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : "auto"}
          decoding="async"
          onLoad={() => setLoaded(true)}
          initial={false}
          animate={{ opacity: loaded ? 1 : 0 }}
          transition={{ duration: 0.35, ease: "easeOut" }}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      <m.div
        aria-hidden
        initial={false}
        animate={{ opacity: dim ? 0.55 : 0 }}
        transition={{ duration: 0.3 }}
        className="pointer-events-none absolute inset-0 bg-background"
      />
    </m.div>
  );
};
