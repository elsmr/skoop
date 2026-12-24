import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

const artVariants = cva("relative isolate block overflow-hidden bg-muted", {
  variants: {
    ratio: { video: "aspect-video", poster: "aspect-2/3", free: "" },
    radius: { none: "rounded-none", sm: "rounded-sm", md: "rounded-md", card: "rounded-(--card-radius)" },
  },
  defaultVariants: { ratio: "video", radius: "card" },
});

// A picture in a fixed frame. Until it loads, or when it fails, the frame shows
// `fallback` (any CSS background) or the muted surface. `onColor` hands the
// loaded image over for colour sampling; what to do with it is the caller's.
// Children sit over the picture: a scrim, a badge, progress.
function Art({
  src,
  alt = "",
  ratio,
  radius,
  fallback,
  onColor,
  eager = false,
  className,
  style,
  children,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof artVariants> & {
    src?: string;
    alt?: string;
    fallback?: string;
    onColor?: (img: HTMLImageElement) => void;
    eager?: boolean;
  }) {
  const [loaded, setLoaded] = React.useState<string>();
  return (
    <span
      data-slot="art"
      className={cn(artVariants({ ratio, radius }), className)}
      style={fallback === undefined ? style : { background: fallback, ...style }}
      {...props}
    >
      {src !== undefined && (
        <img
          src={src}
          alt={alt}
          loading={eager ? "eager" : "lazy"}
          fetchPriority={eager ? "high" : "auto"}
          decoding="async"
          data-loaded={loaded === src || undefined}
          onLoad={(e) => {
            setLoaded(src);
            onColor?.(e.currentTarget);
          }}
          className="absolute inset-0 size-full object-cover opacity-0 transition-opacity duration-(--duration-slow) ease-(--ease-out) data-loaded:opacity-100"
        />
      )}
      {children}
    </span>
  );
}

export { Art };
