import { Check, Rss } from "lucide-react";
import { useState } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { Select } from "@/shared/ui/select";
import { cn } from "@/shared/utils";
import { m as msg } from "@/paraglide/messages";

export const s00 = (n: number) => `S${String(n).padStart(2, "0")}`;

// Human words for a follow scope (core: plan/scope.ts).
export const scopeWords = (scope: string) => {
  if (scope === "*") return msg.scope_any();
  if (scope === "new") return msg.scope_new();
  if (scope === "all") return msg.scope_all();
  const from = scope.match(/^from:S(\d+)$/);
  if (from) return msg.scope_from({ n: Number(from[1]) });
  const one = scope.match(/^S(\d+)$/);
  if (one) return msg.scope_one({ n: Number(one[1]) });
  return scope;
};

type Choice = { scope: string; title: string; hint: string };

// "What should be grabbed on its own?" — the scopes core supports, in words.
export const AutoDialog = ({
  open,
  onOpenChange,
  seasons,
  onPick,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  seasons: number[];
  onPick: (scope: string) => void;
}) => {
  const latest = seasons.at(-1);
  // The season picked for "the last two"; until one is, the newest.
  const [picked, setSeason] = useState<number>();
  const [scope, setScope] = useState("new");
  const season = picked ?? latest;
  const choices: Choice[] = [
    {
      scope: "new",
      title: msg.auto_new(),
      hint: msg.auto_new_hint(),
    },
    {
      scope: "all",
      title: msg.auto_all(),
      hint: msg.auto_all_hint(),
    },
    ...(season !== undefined
      ? [
          {
            scope: `from:${s00(season)}`,
            title: msg.auto_from({ n: season }),
            hint: msg.auto_from_hint(),
          },
          {
            scope: s00(season),
            title: msg.auto_one({ n: season }),
            hint: msg.auto_one_hint(),
          },
        ]
      : []),
  ];
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{msg.auto_download()}</DialogTitle>
          <DialogDescription>{msg.auto_download_description()}</DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          {choices.map((c) => (
            <button
              key={c.scope}
              onClick={() => setScope(c.scope)}
              className={cn(
                "flex w-full items-start gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors hover:bg-accent/50",
                scope === c.scope && "border-foreground/40 bg-accent/40",
              )}
            >
              <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border">
                {scope === c.scope && <Check className="size-3" />}
              </span>
              <span className="min-w-0">
                <span className="block text-sm">{c.title}</span>
                <span className="block text-xs text-muted-foreground">{c.hint}</span>
              </span>
            </button>
          ))}
          {seasons.length > 1 && (
            <div className="flex items-center gap-2 pl-1 pt-1 text-xs text-muted-foreground">
              {msg.season_for_last_two()}
              <Select
                size="sm"
                className="w-auto"
                value={season}
                onChange={(e) => {
                  const n = Number(e.target.value);
                  setSeason(n);
                  setScope((s) => (s.startsWith("from:") ? `from:${s00(n)}` : /^S\d+$/.test(s) ? s00(n) : s));
                }}
              >
                {seasons.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </Select>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {msg.cancel()}
          </Button>
          <Button onClick={() => onPick(scope)}>
            <Rss className="size-4" /> {msg.turn_on()}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
