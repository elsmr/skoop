import type * as React from "react";
import { Avatar as AvatarPrimitive } from "radix-ui";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

const avatarVariants = cva(
  "relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-secondary font-semibold text-secondary-foreground select-none",
  {
    variants: {
      size: { sm: "size-6 text-2xs", md: "size-8 text-meta", lg: "size-11 text-body" },
    },
    defaultVariants: { size: "md" },
  },
);

// First letters of the first and last word: "Ada Lovelace" → AL, "dev" → D.
const initials = (name: string) => {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? (words.at(-1)?.[0] ?? "") : "";
  return (first + last).toUpperCase();
};

// A person: their picture when there is one, their initials until it loads or
// when it fails. Decorative beside their name; `label` names it when alone.
function Avatar({
  name,
  src,
  size,
  label,
  className,
  ...props
}: Omit<React.ComponentProps<typeof AvatarPrimitive.Root>, "children"> &
  VariantProps<typeof avatarVariants> & { name: string; src?: string; label?: string }) {
  return (
    <AvatarPrimitive.Root
      data-slot="avatar"
      role={label === undefined ? undefined : "img"}
      aria-label={label}
      aria-hidden={label === undefined || undefined}
      className={cn(avatarVariants({ size }), className)}
      {...props}
    >
      {src !== undefined && <AvatarPrimitive.Image src={src} alt="" className="size-full object-cover" />}
      <AvatarPrimitive.Fallback aria-hidden>{initials(name)}</AvatarPrimitive.Fallback>
    </AvatarPrimitive.Root>
  );
}

export { Avatar, initials };
