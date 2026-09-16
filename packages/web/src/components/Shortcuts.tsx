import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { keyLabel, native, SHORTCUTS, type Shortcut } from "@/keys";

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

// A tooltip that ends in the shortcut's keys: "Downloads  [D]". `keys` are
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

const GROUPS: Shortcut["group"][] = ["Find", "Go", "Act"];
const NAV: [string, string][] = [
  ["↑ ↓ ← →", "Move between titles"],
  ["Enter", "Open the focused title"],
  ["Esc", "Close a panel"],
  ["Tab", "Next control"],
];

export const ShortcutsDialog = ({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>Keyboard shortcuts</DialogTitle>
        <DialogDescription>Single keys work whenever you are not typing in a field.</DialogDescription>
      </DialogHeader>
      <div className="grid gap-6 sm:grid-cols-2">
        {GROUPS.map((g) => (
          <section key={g}>
            <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{g}</h3>
            <dl className="space-y-1.5">
              {SHORTCUTS.filter((s) => s.group === g).map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-3 text-sm">
                  <dt className="text-foreground/90">{s.label}</dt>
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
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Navigate</h3>
          <dl className="space-y-1.5">
            {NAV.map(([k, label]) => (
              <div key={k} className="flex items-center justify-between gap-3 text-sm">
                <dt className="text-foreground/90">{label}</dt>
                <dd>
                  <Kbd>{k}</Kbd>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
      <p className="text-xs text-muted-foreground">
        Metadata and artwork from TMDB, OMDB, TVmaze and Cinemeta. This product uses the TMDB API but is not endorsed or
        certified by TMDB.
      </p>
    </DialogContent>
  </Dialog>
);
