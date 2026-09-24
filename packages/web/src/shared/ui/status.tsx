import { Circle, CircleAlert, CircleCheck, CircleDashed, TriangleAlert } from "lucide-react";
import { cn } from "@/shared/utils";

export type Status = "ok" | "warn" | "bad" | "busy" | "off";

const ICON = {
  ok: [CircleCheck, "text-success"],
  warn: [TriangleAlert, "text-warning"],
  bad: [CircleAlert, "text-destructive"],
  busy: [CircleDashed, "text-muted-foreground"],
  off: [Circle, "text-muted-foreground/60"],
} as const;

// How a check or a job stands. Named for screen readers when `label` is set;
// otherwise the text beside it says it.
function StatusIcon({ status, label, className }: { status: Status; label?: string; className?: string }) {
  const [Icon, tint] = ICON[status];
  return (
    <Icon
      aria-label={label}
      aria-hidden={label === undefined || undefined}
      role={label === undefined ? undefined : "img"}
      className={cn("size-4 shrink-0", tint, className)}
    />
  );
}

export { StatusIcon };
