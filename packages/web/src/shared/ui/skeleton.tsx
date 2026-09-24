import * as React from "react";
import { cn } from "@/shared/utils";

// The box something will fill once it loads; give it that thing's size.
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return <div aria-hidden className={cn("shimmer rounded-lg", className)} {...props} />;
}

export { Skeleton };
