import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "./utils";

// The type scale as styles. `eyebrow` is the quiet label over a group: a
// section of settings, a list, a card.
const textVariants = cva("", {
  variants: {
    variant: {
      "2xs": "text-2xs",
      meta: "text-meta",
      body: "text-body",
      eyebrow: "text-meta font-medium text-muted-foreground",
      title: "text-title font-semibold",
      "display-sm": "text-display-sm font-semibold",
      display: "text-display font-semibold",
    },
    tone: {
      inherit: "",
      default: "text-foreground",
      muted: "text-muted-foreground",
      faint: "text-faint",
    },
  },
  defaultVariants: { tone: "inherit" },
});

type TextVariant = "2xs" | "meta" | "body" | "eyebrow";
type HeadingVariant = "eyebrow" | "title" | "display-sm" | "display";
type Tone = VariantProps<typeof textVariants>["tone"];

function Text({
  as: Comp = "p",
  variant = "body",
  tone,
  className,
  ...props
}: React.HTMLAttributes<HTMLElement> & {
  as?: "p" | "span" | "div" | "small" | "strong" | "dt" | "dd" | "li" | "figcaption";
  variant?: TextVariant;
  tone?: Tone;
}) {
  return <Comp data-slot="text" className={cn(textVariants({ variant, tone }), className)} {...props} />;
}

function Heading({
  as: Comp = "h2",
  variant = "title",
  tone,
  className,
  ...props
}: React.HTMLAttributes<HTMLHeadingElement> & {
  as?: "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
  variant?: HeadingVariant;
  tone?: Tone;
}) {
  return <Comp data-slot="heading" className={cn(textVariants({ variant, tone }), className)} {...props} />;
}

export { Heading, Text, textVariants };
