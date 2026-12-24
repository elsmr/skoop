import * as React from "react";
import { cn } from "./utils";

// `size` is the control's height, as on Button and Select; the native
// character-width attribute is never used here.
function Input({
  className,
  type,
  size = "default",
  ...props
}: Omit<React.ComponentProps<"input">, "size"> & { size?: "sm" | "default" }) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        "w-full min-w-0 rounded-lg border border-input bg-background px-3 py-1 transition-[color,box-shadow,border-color] outline-none selection:bg-primary selection:text-primary-foreground file:inline-flex file:h-7 file:border-0 file:bg-transparent file:text-meta file:font-medium file:text-foreground placeholder:text-muted-foreground disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50",
        size === "sm" ? "h-7 text-meta pointer-coarse:text-field" : "h-9 text-body pointer-coarse:text-field",
        "focus-visible:border-ring focus-visible:inset-ring-1 focus-visible:inset-ring-ring",
        "aria-invalid:border-destructive aria-invalid:inset-ring-1 aria-invalid:inset-ring-destructive",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
