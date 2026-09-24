import * as React from "react";
import { cn } from "@/shared/utils";

// A bordered list of rows, each separated by a rule.
function List({ className, ...props }: React.ComponentProps<"ul">) {
  return <ul className={cn("divide-y rounded-lg border", className)} {...props} />;
}

// One row: an icon, a title with a line under it, actions on the right.
function ListRow({
  icon,
  title,
  sub,
  children,
}: {
  icon?: React.ReactNode;
  title: React.ReactNode;
  sub?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex items-center gap-3 px-3 py-2.5">
      {icon}
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm">{title}</div>
        {sub && <div className="truncate text-xs text-muted-foreground">{sub}</div>}
      </div>
      {children}
    </li>
  );
}

// Where a list would be, when it has nothing in it.
function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{children}</div>
  );
}

export { Empty, List, ListRow };
