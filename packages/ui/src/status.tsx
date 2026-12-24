import { Circle, CircleAlert, CircleCheck, CircleDashed, TriangleAlert } from "lucide-react";
import { Icon } from "./icon";
import { cn } from "./utils";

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
  const [glyph, tint] = ICON[status];
  return <Icon icon={glyph} label={label} className={cn(tint, className)} />;
}

export { StatusIcon };
