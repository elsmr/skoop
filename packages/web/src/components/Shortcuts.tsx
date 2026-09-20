import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { keyLabel, native, SHORTCUTS, type Shortcut } from "@/keys";
import { m as msg } from "@/paraglide/messages";

// `dark`: sits on a tooltip, whose colours are inverted.
export const Kbd = ({
  children,
  className,
  dark,
}: {
  children: React.ReactNode;
  className?: string;
  dark?: boolean;
}) => (
  <kbd
    className={cn(
      "inline-flex h-5 min-w-5 items-center justify-center rounded border px-1 font-mono text-[10px]",
      dark ? "border-white/20 bg-white/10 text-white/80" : "border-border bg-background text-muted-foreground",
      className,
    )}
  >
    {children}
  </kbd>
);

// A tooltip that ends in the shortcut's keys: "Activity  [D]". `keys` are
// chords as in keys.ts, or already-rendered labels such as "Space".
export const Tip = ({
  label,
  keys = [],
  side,
  children,
}: {
  label: string;
  keys?: string[];
  side?: "top" | "bottom" | "left" | "right";
  children: React.ReactNode;
}) => (
  <Tooltip>
    <TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent side={side} className="flex items-center gap-2 py-1 pr-1.5">
      {label}
      {keys.length > 0 && (
        <span className="flex gap-0.5">
          {native(keys).map((k) => (
            <Kbd key={k} dark>
              {keyLabel(k)}
            </Kbd>
          ))}
        </span>
      )}
    </TooltipContent>
  </Tooltip>
);

const GROUPS: { id: Shortcut["group"]; label: () => string }[] = [
  { id: "find", label: msg.group_find },
  { id: "go", label: msg.group_go },
  { id: "act", label: msg.group_act },
];
const NAV: [string, () => string][] = [
  ["↑ ↓ ← →", msg.nav_move],
  ["Enter", msg.nav_open],
  ["Esc", msg.nav_close],
  ["Tab", msg.nav_next_control],
];

export const ShortcutsDialog = ({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{msg.keyboard_shortcuts()}</DialogTitle>
        <DialogDescription>{msg.shortcuts_description()}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-6 sm:grid-cols-2">
        {GROUPS.map((g) => (
          <section key={g.id}>
            <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{g.label()}</h3>
            <dl className="space-y-1.5">
              {SHORTCUTS.filter((s) => s.group === g.id).map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-3 text-sm">
                  <dt className="text-foreground/90">{s.label()}</dt>
                  <dd className="flex shrink-0 gap-1">
                    {native(s.keys).map((k) => (
                      <Kbd key={k}>{keyLabel(k)}</Kbd>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <section>
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{msg.navigate()}</h3>
          <dl className="space-y-1.5">
            {NAV.map(([k, label]) => (
              <div key={k} className="flex items-center justify-between gap-3 text-sm">
                <dt className="text-foreground/90">{label()}</dt>
                <dd>
                  <Kbd>{k}</Kbd>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
      <p className="text-xs text-muted-foreground">{msg.attribution()}</p>
    </DialogContent>
  </Dialog>
);
