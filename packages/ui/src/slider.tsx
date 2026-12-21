import * as React from "react";
import { Slider as SliderPrimitive } from "radix-ui";
import { cn } from "./utils";

type Props = Omit<
  React.ComponentProps<typeof SliderPrimitive.Root>,
  "value" | "defaultValue" | "onValueChange" | "onValueCommit" | "aria-label"
> & {
  value: number;
  onValueChange: (v: number) => void;
  // Once per gesture: the pointer let go, or a key pressed.
  onValueCommit?: (v: number) => void;
  label: string;
  // What a screen reader says for the value, e.g. "80%"; the number otherwise.
  valueText?: (v: number) => string;
};

// One value on a track. `children` draw inside the track, under the fill
// (a buffered range, say).
function Slider({ value, onValueChange, onValueCommit, label, valueText, className, children, ...props }: Props) {
  return (
    <SliderPrimitive.Root
      data-slot="slider"
      value={[value]}
      onValueChange={([v]) => v !== undefined && onValueChange(v)}
      onValueCommit={([v]) => v !== undefined && onValueCommit?.(v)}
      className={cn(
        "group/slider relative flex h-6 w-full touch-none items-center select-none data-disabled:opacity-40",
        className,
      )}
      {...props}
    >
      <SliderPrimitive.Track className="relative h-(--progress-h) grow overflow-hidden rounded-full bg-input transition-[height] duration-(--duration-fast) group-hover/slider:h-(--progress-h-active) group-has-focus-visible/slider:h-(--progress-h-active)">
        {children}
        <SliderPrimitive.Range className="absolute h-full bg-foreground" />
      </SliderPrimitive.Track>
      <SliderPrimitive.Thumb
        aria-label={label}
        aria-valuetext={valueText?.(value)}
        className="relative block size-4 rounded-full bg-foreground shadow-knob outline-none transition-[scale] duration-(--duration-fast) after:absolute after:-inset-1 pointer-coarse:after:-inset-3 hover:scale-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background data-disabled:pointer-events-none"
      />
    </SliderPrimitive.Root>
  );
}

export { Slider };
