import type * as React from "react";
import { LoaderCircle } from "lucide-react";
import { Icon } from "./icon";
import { cn } from "./utils";

// Something is under way. Named by `label` when nothing beside it says what;
// otherwise silent, so the text next to it is read once.
function Spinner({ className, ...props }: Omit<React.ComponentProps<typeof Icon>, "icon">) {
  return <Icon data-slot="spinner" icon={LoaderCircle} className={cn("animate-spin", className)} {...props} />;
}

export { Spinner };
