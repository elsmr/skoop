import * as React from "react";
import { RadioGroup as RadioGroupPrimitive } from "radix-ui";
import { cn } from "./utils";

// One of a few choices, each with room for a sentence; ↑/↓ move the choice.
// `label` names the group.
function RadioGroup({
  label,
  className,
  ...props
}: Omit<React.ComponentProps<typeof RadioGroupPrimitive.Root>, "aria-label"> & { label: string }) {
  return (
    <RadioGroupPrimitive.Root
      data-slot="radio-group"
      aria-label={label}
      className={cn("grid gap-2", className)}
      {...props}
    />
  );
}

// The dot and its label in one, like Checkbox.
function Radio({
  className,
  children,
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Item> & { children: React.ReactNode }) {
  return (
    <label
      data-slot="radio"
      className={cn(
        "flex cursor-pointer items-center gap-2.5 has-disabled:cursor-not-allowed has-disabled:text-muted-foreground",
        className,
      )}
    >
      <RadioGroupPrimitive.Item
        className="peer relative grid size-4.5 shrink-0 place-items-center rounded-full bg-input outline-none transition-colors duration-(--duration-fast) after:absolute after:-inset-1 pointer-coarse:after:-inset-3 hover:bg-foreground/25 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40 data-[state=checked]:bg-primary"
        {...props}
      >
        <RadioGroupPrimitive.Indicator className="size-2 rounded-full bg-primary-foreground" />
      </RadioGroupPrimitive.Item>
      {children}
    </label>
  );
}

export { Radio, RadioGroup };
