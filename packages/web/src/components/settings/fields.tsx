// Bits the daemon-side settings tabs share.
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export const Field = ({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: ReactNode;
  htmlFor?: string;
  children: ReactNode;
}) => (
  <div>
    <label htmlFor={htmlFor} className="mb-1.5 block text-sm">
      {label}
    </label>
    {children}
    {hint && <p className="mt-1 text-xs text-muted-foreground">{hint}</p>}
  </div>
);

export const Switch = ({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={cn(
      "relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-40",
      checked ? "bg-primary" : "bg-muted-foreground/30",
    )}
  >
    <span
      className={cn(
        "absolute top-0.5 left-0.5 size-4 rounded-full bg-background shadow-sm transition-transform",
        checked ? "translate-x-4" : "translate-x-0",
      )}
    />
  </button>
);

export const selectClass = "h-9 w-full rounded-md border bg-input/30 px-2 text-sm text-foreground";

// One row of a list: name, a line under it, actions on the right.
export const Row = ({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) => (
  <li className="flex items-center gap-3 px-3 py-2.5">
    <div className="min-w-0 flex-1">
      <div className="truncate text-sm">{title}</div>
      {sub && <div className="truncate text-xs text-muted-foreground">{sub}</div>}
    </div>
    {children}
  </li>
);

export const Empty = ({ children }: { children: ReactNode }) => (
  <div className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">{children}</div>
);
