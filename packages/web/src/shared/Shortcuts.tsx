import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
  Heading,
  Kbd,
  KbdCombo,
} from "@skoop/ui";
import { keyLabels, native, SHORTCUTS, type Shortcut } from "@/keys";
import { m as msg } from "@/paraglide/messages";

// A tooltip that ends in the shortcut's keys: "Activity  [D]". `keys` are
// chords as in keys.ts.
export const Tip = ({
  label,
  keys = [],
  side,
  above,
  children,
}: {
  label: React.ReactNode;
  keys?: string[];
  side?: "top" | "bottom" | "left" | "right";
  // Pixels between it and what it labels, when something in between must stay in view.
  above?: number;
  children: React.ReactNode;
}) => (
  <Tooltip>
    <TooltipTrigger asChild>{children}</TooltipTrigger>
    <TooltipContent
      side={side}
      sideOffset={above}
      collisionPadding={above && 8}
      className="flex items-center gap-2 py-1 pr-1.5"
    >
      {label}
      {keys.length > 0 && (
        <span className="flex gap-0.5">
          {native(keys).map((k) => (
            <KbdCombo key={k} keys={keyLabels(k)} />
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
  { id: "card", label: msg.group_card },
  { id: "player", label: msg.group_player },
];
const NAV: [string, () => string][] = [
  ["↑ ↓ ← →", msg.nav_move],
  ["Enter", msg.nav_open],
  ["Esc", msg.nav_close],
  ["Tab", msg.nav_next_control],
];

export const ShortcutsDialog = ({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) => (
  <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent closeLabel={msg.close()} className="sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>{msg.keyboard_shortcuts()}</DialogTitle>
        <DialogDescription>{msg.shortcuts_description()}</DialogDescription>
      </DialogHeader>
      <div className="grid gap-6 sm:grid-cols-2">
        {GROUPS.map((g) => (
          <section key={g.id}>
            <Heading as="h3" variant="eyebrow" className="mb-2">
              {g.label()}
            </Heading>
            <dl className="space-y-1.5">
              {SHORTCUTS.filter((s) => s.group === g.id).map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-3 text-body">
                  <dt className="text-foreground/90">{s.label()}</dt>
                  <dd className="flex shrink-0 gap-1">
                    {native(s.keys).map((k) => (
                      <KbdCombo key={k} keys={keyLabels(k)} />
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
        <section>
          <Heading as="h3" variant="eyebrow" className="mb-2">
            {msg.navigate()}
          </Heading>
          <dl className="space-y-1.5">
            {NAV.map(([k, label]) => (
              <div key={k} className="flex items-center justify-between gap-3 text-body">
                <dt className="text-foreground/90">{label()}</dt>
                <dd>
                  <Kbd>{k}</Kbd>
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
      <p className="text-2xs text-muted-foreground">{msg.attribution()}</p>
    </DialogContent>
  </Dialog>
);
