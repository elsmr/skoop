import * as React from "react";
import { cn } from "./utils";

// A raised list of rows, each separated by a hairline.
function List({ className, ...props }: React.ComponentProps<"ul">) {
  return <ul className={cn("divide-y rounded-lg bg-card shadow-raised", className)} {...props} />;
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
        <div className="truncate text-body">{title}</div>
        {sub && <div className="truncate text-meta text-muted-foreground">{sub}</div>}
      </div>
      {children}
    </li>
  );
}

export { List, ListRow };
