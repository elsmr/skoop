import { expect, test } from "bun:test";
import { cn } from "./utils";

test.each([
  ["text-meta text-muted-foreground", "text-meta text-muted-foreground"],
  ["text-meta text-body", "text-body"],
  ["text-display-sm text-title", "text-title"],
  ["shadow-float shadow-scrim/50", "shadow-float shadow-scrim/50"],
  ["shadow-sm shadow-float", "shadow-float"],
  ["rounded-xs rounded-xl", "rounded-xl"],
  ["max-w-page max-w-md", "max-w-md"],
  ["ease-std ease-spring", "ease-spring"],
  ["font-mono font-sans", "font-sans"],
  ["tracking-[0.1em] tracking-eyebrow", "tracking-eyebrow"],
])("cn(%p) is %p: our token scales merge as their utility, not as colours", (input, out) => {
  expect(cn(input)).toBe(out);
});
