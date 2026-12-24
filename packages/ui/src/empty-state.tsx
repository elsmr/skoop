import * as React from "react";
import { cn } from "./utils";

// Where a list, shelf or result would be, when it has nothing in it: an icon, the one line that says so, what else
// is worth knowing, and the way out; any of them may be left out. `sm` sits inside a panel (the tray, a palette); default holds a page.
function EmptyState({
  icon,
  title,
  action,
  size = "default",
  className,
  children,
  ...props
}: Omit<React.ComponentProps<"div">, "title"> & {
  icon?: React.ReactNode;
  title?: React.ReactNode;
  action?: React.ReactNode;
  size?: "default" | "sm";
}) {
  return (
    <div
      data-slot="empty-state"
      data-size={size}
      className={cn(
        "flex flex-col items-center text-center text-balance",
        size === "sm" ? "gap-1.5 px-4 py-5 text-meta" : "gap-2 px-6 py-16 text-body",
        className,
      )}
      {...props}
    >
      {icon && (
        <span
          aria-hidden
          className={cn(
            "mb-1 grid place-items-center rounded-full bg-accent text-muted-foreground",
            size === "sm"
              ? "size-8 [&_svg:not([class*='size-'])]:size-4"
              : "size-12 [&_svg:not([class*='size-'])]:size-5",
          )}
        >
          {icon}
        </span>
      )}
      {title && <p className="font-medium text-foreground">{title}</p>}
      {children && <div className="max-w-prose text-muted-foreground">{children}</div>}
      {action && <div className={size === "sm" ? "mt-1" : "mt-3"}>{action}</div>}
    </div>
  );
}

export { EmptyState };
