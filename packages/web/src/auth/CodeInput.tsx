import * as m from "motion/react-m";
import { cn } from "@/shared/utils";
import { m as msg } from "@/paraglide/messages";

// The setup code: 8 Crockford base32 symbols, shown as ABCD-EFGH. Mirrors
// core normalizeSetupCode so what the boxes show is what the daemon compares.
export const CODE_LENGTH = 8;
export const normalizeCode = (raw: string) =>
  raw
    .toUpperCase()
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0")
    .replace(/[^0-9A-HJKMNP-TV-Z]/g, "")
    .slice(0, CODE_LENGTH);

export type Verdict = "typing" | "checking" | "ok" | "bad";

// The boxes alone: a code someone else typed, or one still being typed
// (`active` is the box the caret is in, -1 for none).
export const CodeCells = ({
  value,
  active = -1,
  verdict = "typing",
  small = false,
}: {
  value: string;
  active?: number;
  verdict?: Verdict;
  small?: boolean;
}) => {
  const busy = verdict === "checking";
  return (
    <div aria-hidden className="flex items-center justify-center gap-1.5">
      {Array.from({ length: CODE_LENGTH }, (_, i) => (
        <span key={i} className="contents">
          {i === CODE_LENGTH / 2 && <span className="mx-0.5 h-1 w-3 rounded-full bg-muted-foreground/50" />}
          <span
            className={cn(
              "grid place-items-center rounded-xl border-2 font-bold tabular-nums transition-[border-color,box-shadow,background-color,color] duration-200",
              small ? "h-10 w-8 text-lg" : "h-14 w-12 text-2xl",
              value[i] ? "border-foreground/25 bg-background text-foreground" : "border-border bg-muted/40",
              busy && "animate-pulse text-muted-foreground",
              verdict === "ok" && "border-success text-success",
              verdict === "bad" && "border-destructive/70",
              i === active &&
                "group-focus-within:border-ring group-focus-within:shadow-[0_0_0_3px_oklch(from_var(--ring)_l_c_h_/_10%),0_0_12px_1px_oklch(from_var(--ring)_l_c_h_/_18%)]",
            )}
          >
            {value[i] ?? ""}
          </span>
        </span>
      ))}
    </div>
  );
};

// One real input (paste, mobile keyboards, screen readers) drawn as boxes.
export const CodeInput = ({
  value,
  verdict,
  shakes,
  onChange,
  label = msg.setup_code(),
  onSubmit,
}: {
  value: string;
  verdict: Verdict;
  shakes: number;
  onChange: (v: string) => void;
  label?: string;
  // Enter with a full code.
  onSubmit?: () => void;
}) => {
  const busy = verdict === "checking";
  const active = verdict === "typing" ? Math.min(value.length, CODE_LENGTH - 1) : -1;
  return (
    <m.div
      key={shakes}
      animate={verdict === "bad" ? { x: [0, -10, 10, -7, 7, -3, 0] } : { x: 0 }}
      transition={{ duration: 0.45 }}
      className="group relative"
    >
      <CodeCells value={value} active={active} verdict={verdict} />
      <input
        className="absolute inset-0 size-full cursor-text opacity-0"
        aria-label={label}
        onKeyDown={(e) => {
          if (e.key === "Enter" && value.length === CODE_LENGTH) onSubmit?.();
        }}
        value={value}
        onChange={(e) => onChange(normalizeCode(e.target.value))}
        maxLength={CODE_LENGTH + 1}
        autoComplete="one-time-code"
        autoCapitalize="characters"
        spellCheck={false}
        // Password managers offer to fill or save here; each has its own opt-out.
        data-1p-ignore
        data-lpignore="true"
        data-bwignore
        data-form-type="other"
        disabled={busy || verdict === "ok"}
        autoFocus
      />
    </m.div>
  );
};
