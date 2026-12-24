import * as React from "react";
import { Check, Minus } from "lucide-react";
import { Checkbox as CheckboxPrimitive } from "radix-ui";
import { cn } from "./utils";

const box =
  "peer relative grid size-4.5 shrink-0 place-items-center rounded-xs bg-input text-primary-foreground outline-none transition-colors duration-(--duration-fast) after:absolute after:-inset-1 pointer-coarse:after:-inset-3 hover:bg-foreground/25 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40 data-[state=checked]:bg-primary data-[state=indeterminate]:bg-primary [&_svg]:size-3.5 [&_svg]:stroke-3";

// The box and its label in one: the label is the name, and clicking it ticks
// the box. `checked="indeterminate"` shows a group that is partly ticked.
function Checkbox({
  className,
  children,
  ...props
}: React.ComponentProps<typeof CheckboxPrimitive.Root> & { children: React.ReactNode }) {
  return (
    <label
      data-slot="checkbox"
      className={cn(
        "flex cursor-pointer items-center gap-2.5 has-disabled:cursor-not-allowed has-disabled:text-muted-foreground",
        className,
      )}
    >
      <CheckboxPrimitive.Root className={box} {...props}>
        <CheckboxPrimitive.Indicator asChild>
          {props.checked === "indeterminate" ? <Minus aria-hidden /> : <Check aria-hidden />}
        </CheckboxPrimitive.Indicator>
      </CheckboxPrimitive.Root>
      {children}
    </label>
  );
}

export { Checkbox };
