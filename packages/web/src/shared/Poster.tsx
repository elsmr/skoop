import * as m from "motion/react-m";
import { useState } from "react";
import { DUR, EASE, cn } from "@skoop/ui";
import { hues } from "@/library/model";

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

// Three layers: a generated gradient with the title (always), a shimmer
// while the daemon is still looking the title up, and the real poster
// fading in over both once it has loaded.
export const Poster = ({ imdbId, title, src, pending, dim, className, layoutId, eager }: Props) => {
  const [loaded, setLoaded] = useState(false);
  // Motion scale-corrects a radius only from px in style: the class's, read once the art is shared.
  const [radius, setRadius] = useState<string>();
  const [h1, h2] = hues(imdbId);
  return (
    <m.div
      // Motion registers a layoutId only on mount; the art state above survives.
      key={layoutId}
      layoutId={layoutId}
      ref={(el) => {
        if (el && layoutId) setRadius(getComputedStyle(el).borderTopLeftRadius);
      }}
      className={cn(
        "relative aspect-[2/3] w-full overflow-hidden rounded-lg bg-muted ring-offset-2 ring-offset-background transition-shadow group-focus-visible:ring-1 group-focus-visible:ring-ring",
        className,
      )}
      style={{
        backgroundImage: `linear-gradient(160deg, oklch(0.35 0.06 ${h1}), oklch(0.18 0.04 ${h2}))`, // token-exempt: hues from the id
        borderRadius: layoutId ? radius : undefined,
      }}
    >
      {pending ? (
        <div className="shimmer absolute inset-0 bg-transparent" />
      ) : loaded ? null : (
        <div aria-hidden className="absolute inset-0 flex items-end p-3">
          <span className="line-clamp-4 text-balance font-semibold leading-tight text-scrim-foreground/80 [font-size:clamp(var(--text-2xs),1.4vw,var(--text-body))]">
            {title}
          </span>
        </div>
      )}
      {src && (
        <m.img
          src={src}
          alt=""
          loading={eager ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : "auto"}
          decoding="async"
          onLoad={() => setLoaded(true)}
          initial={false}
          animate={{ opacity: loaded ? 1 : 0 }}
          transition={{ duration: DUR.slow, ease: EASE.out }}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
      <m.div
        aria-hidden
        initial={false}
        animate={{ opacity: dim ? 0.55 : 0 }}
        transition={{ duration: DUR.slow }}
        className="pointer-events-none absolute inset-0 bg-background"
      />
    </m.div>
  );
};
