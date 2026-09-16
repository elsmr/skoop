import { ArrowLeft, Check, CircleHelp, Loader2 } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { Popover } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import logo from "../logo.svg";

// The authorization server's login page. It sets the daemon's session
// cookie, then sends the browser back to the /oauth/authorize URL it came
// from (or starts a fresh authorization). While the install has no owner,
// the same page claims it: the setup code the daemon printed is checked
// first, then the owner account is created.
type Status = { claimable: boolean; user: { name: string; role: string } | null; secure: boolean };
const isStatus = (x: unknown): x is Status =>
  typeof x === "object" && x !== null && "claimable" in x && typeof x.claimable === "boolean" && "user" in x;

const post = async (path: string, body: unknown) => {
  const res = await fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data: { error?: string } = await res.json().catch(() => ({}));
  return res.ok ? undefined : { status: res.status, message: data.error ?? `${res.status} ${res.statusText}` };
};

// Server messages are lowercase sentences; the page speaks in sentence case.
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// The setup code: 8 Crockford base32 symbols, shown as ABCD-EFGH. Mirrors
// core normalizeSetupCode so what the boxes show is what the daemon compares.
const CODE_LENGTH = 8;
const normalizeCode = (raw: string) =>
  raw
    .toUpperCase()
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0")
    .replace(/[^0-9A-HJKMNP-TV-Z]/g, "")
    .slice(0, CODE_LENGTH);

type Verdict = "typing" | "checking" | "ok" | "bad";

// One real input (paste, mobile keyboards, screen readers) drawn as boxes.
const CodeInput = ({
  value,
  verdict,
  shakes,
  onChange,
}: {
  value: string;
  verdict: Verdict;
  shakes: number;
  onChange: (v: string) => void;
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
      <div aria-hidden className="flex items-center justify-center gap-1.5">
        {Array.from({ length: CODE_LENGTH }, (_, i) => (
          <span key={i} className="contents">
            {i === CODE_LENGTH / 2 && <span className="mx-0.5 h-1 w-3 rounded-full bg-muted-foreground/50" />}
            <span
              className={cn(
                "grid h-14 w-12 place-items-center rounded-xl border-2 text-2xl font-bold tabular-nums transition-[border-color,box-shadow,background-color,color] duration-200",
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
      <input
        className="absolute inset-0 size-full cursor-text opacity-0"
        aria-label="Setup code"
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

// Every place the setup code turns up. A popover rather than a tooltip so a
// tap opens it too; hover is wired by hand because Radix popovers only click.
const codeSources = [
  ["Server", <code className="font-mono">skoop claim</code>],
  ["Docker", <code className="font-mono">docker exec -it skoop skoop claim</code>],
  [
    "Logs",
    <>
      <code className="font-mono">skoop service logs</code> or <code className="font-mono">docker logs skoop</code>
    </>,
  ],
  [
    "Link",
    <>
      the logged <code className="font-mono">/claim?token=…</code> URL fills the code in
    </>,
  ],
] as const;
const CLOSE_MS = 150;

const WhereElse = () => {
  const [open, setOpen] = useState(false);
  const closing = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Mouse only: on touch the tap would open here and the click would toggle it shut again.
  const enter = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    clearTimeout(closing.current);
    setOpen(true);
  };
  // Grace period so the pointer can cross the gap into the content.
  const leave = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    closing.current = setTimeout(() => setOpen(false), CLOSE_MS);
  };
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label="Other ways to get the code"
          onPointerEnter={enter}
          onPointerLeave={leave}
          className="-m-1 inline-flex rounded-full p-1 align-middle text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:text-foreground"
        >
          <CircleHelp className="size-3.5" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          sideOffset={6}
          collisionPadding={12}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onPointerEnter={enter}
          onPointerLeave={leave}
          className="z-50 origin-(--radix-popover-content-transform-origin) animate-in rounded-md border border-white/10 bg-neutral-900 px-3 py-2 text-xs text-neutral-50 fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95"
        >
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            {codeSources.map(([where, how]) => (
              <div key={where} className="contents">
                <dt className="text-neutral-400">{where}</dt>
                <dd>{how}</dd>
              </div>
            ))}
          </dl>
          <Popover.Arrow className="size-2.5 translate-y-[calc(-50%_-_2px)] rotate-45 rounded-[2px] bg-neutral-900 fill-neutral-900" />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
};

type Step = "code" | "account";
const slide = {
  initial: (dir: number) => ({ x: dir * 48, opacity: 0 }),
  animate: { x: 0, opacity: 1 },
  exit: (dir: number) => ({ x: dir * -48, opacity: 0 }),
};
const spring = { type: "spring", stiffness: 420, damping: 36, mass: 0.8 } as const;
// Entrance: the card, then its rows. Rows share the slide panel's variant
// labels so they inherit its enter without wiring.
const rise = { initial: { opacity: 0, y: 16 }, animate: { opacity: 1, y: 0 } };
const field = "h-11 text-base md:text-base";
// Checking feels like something happened even when the daemon answers instantly.
const CHECK_MS = 1000;

export const Login = ({ onDone }: { onDone: () => void }) => {
  const [status, setStatus] = useState<Status>();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState(normalizeCode(new URLSearchParams(location.search).get("token") ?? ""));
  const [verdict, setVerdict] = useState<Verdict>("typing");
  const [shakes, setShakes] = useState(0);
  const [step, setStep] = useState<Step>("code");
  const [dir, setDir] = useState(1);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Rows stagger on first paint only; a step change just slides.
  const [entered, setEntered] = useState(false);
  const row = (i: number) => (entered ? spring : { ...spring, delay: 0.3 + i * 0.07 });

  useEffect(() => {
    void fetch("/oauth/status")
      .then((r): Promise<unknown> => r.json())
      .then((x) => (isStatus(x) ? setStatus(x) : setError("Unexpected reply from the daemon")))
      .catch(() => setError("Daemon not reachable"));
  }, []);

  const claim = status?.claimable ?? false;

  const check = async (value: string) => {
    setVerdict("checking");
    setError(undefined);
    const [err] = await Promise.all([
      post("/oauth/claim/check", { token: value }),
      new Promise((r) => setTimeout(r, CHECK_MS)),
    ]);
    if (err) {
      setVerdict("bad");
      setShakes((n) => n + 1);
      setError(sentence(err.message));
      setCode("");
      setTimeout(() => setVerdict("typing"), 500);
      return;
    }
    setVerdict("ok");
    setTimeout(() => {
      setDir(1);
      setStep("account");
    }, 500);
  };

  // A code handed over in the URL is checked as soon as the page knows it may claim.
  useEffect(() => {
    if (claim && step === "code" && verdict === "typing" && code.length === CODE_LENGTH) void check(code);
    // `check` is stable enough: it only closes over setters.
  }, [claim, step, verdict, code]);

  // Signed in and nothing to claim: this page has no job.
  const done = status !== undefined && status.user !== null && !status.claimable;
  useEffect(() => {
    if (done) onDone();
  }, [done]);

  if (!status || done)
    return error ? (
      <main className="grid min-h-dvh place-items-center p-6">
        <p role="alert" className="text-center text-sm text-balance text-destructive">
          {error}
        </p>
      </main>
    ) : null;

  const back = () => {
    setDir(-1);
    setError(undefined);
    setVerdict("typing");
    setCode("");
    setStep("code");
  };
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (claim && step === "code") return;
    setBusy(true);
    const err = claim
      ? await post("/oauth/claim", { token: code, name, password })
      : await post("/oauth/login", { name, password });
    setBusy(false);
    if (!err) return onDone();
    // The code was accepted a moment ago; if it is refused now it rotated under us.
    if (claim && err.status === 403) back();
    setError(sentence(err.message));
  };

  const heading = claim ? (step === "code" ? "Claim this Skoop" : "Create the owner account") : "Welcome back";
  const lede = claim
    ? step === "code"
      ? "This is a fresh Skoop install. Enter the setup code to become its owner."
      : "The owner manages downloads, settings and everyone else’s access."
    : "Sign in to your library.";

  const codeStep = (
    <>
      <m.div variants={rise} transition={row(0)}>
        <CodeInput value={code} verdict={verdict} shakes={shakes} onChange={setCode} />
      </m.div>
      <m.div variants={rise} transition={row(1)} className="h-5 text-center text-sm text-muted-foreground">
        {verdict === "checking" && (
          <span className="inline-flex items-center gap-2">
            <Loader2 className="size-4 animate-spin" /> Checking the code…
          </span>
        )}
        {verdict === "ok" && (
          <span className="inline-flex items-center gap-2 text-success">
            <Check className="size-4" /> That’s the one
          </span>
        )}
        {verdict === "typing" && error && <span className="text-destructive">{error}</span>}
      </m.div>
      <m.p variants={rise} transition={row(2)} className="text-center text-xs text-muted-foreground">
        Get the code with <code className="font-mono">skoop claim</code> on the server. <WhereElse />
      </m.p>
    </>
  );
  const accountStep = (
    <>
      <m.div variants={rise} transition={row(0)}>
        <Input
          className={field}
          aria-label="Name"
          placeholder="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="username"
          autoFocus
          required
        />
      </m.div>
      <m.div variants={rise} transition={row(1)}>
        <Input
          className={field}
          aria-label="Password"
          type="password"
          placeholder={claim ? "Password, 8 characters or more" : "Password"}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={claim ? "new-password" : "current-password"}
          minLength={claim ? 8 : undefined}
          required
        />
      </m.div>
      <m.div variants={rise} transition={row(2)}>
        <Button type="submit" size="lg" className="h-11 w-full text-base" disabled={busy}>
          {busy && <Loader2 className="size-4 animate-spin" />}
          {claim ? "Create owner account" : "Sign in"}
        </Button>
      </m.div>
      {claim && (
        <m.div variants={rise} transition={row(3)}>
          <Button type="button" variant="ghost" size="sm" className="w-full text-muted-foreground" onClick={back}>
            <ArrowLeft className="size-4" /> Use a different code
          </Button>
        </m.div>
      )}
    </>
  );

  return (
    <main className="glow relative grid min-h-dvh place-items-center overflow-hidden p-6">
      <m.form
        initial="initial"
        animate="animate"
        variants={rise}
        transition={{ ...spring, delay: 0.1 }}
        onAnimationComplete={() => setEntered(true)}
        onSubmit={(e) => void submit(e)}
        className="w-full max-w-md space-y-7 rounded-3xl border bg-background/85 px-8 pt-10 pb-8 shadow-xl glass"
      >
        <div className="flex flex-col items-center gap-5 text-center">
          <m.img
            src={logo}
            alt=""
            initial={{ opacity: 0, scale: 0.6, rotate: -20 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            transition={{ type: "spring", stiffness: 260, damping: 18, delay: 0.15 }}
            className="size-20 drop-shadow-[0_12px_32px_oklch(0.5_0.2_22_/_50%)]"
          />
          <div className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight">{heading}</h1>
            <p className="text-sm text-balance text-muted-foreground">{lede}</p>
          </div>
        </div>
        {/* Padding inside the clip so focus rings are not cut off. */}
        <div className="-mx-2 overflow-x-clip px-2">
          <AnimatePresence mode="wait" initial={false} custom={dir}>
            <m.div
              key={claim ? step : "login"}
              custom={dir}
              variants={slide}
              initial="initial"
              animate="animate"
              exit="exit"
              transition={spring}
              className="space-y-3"
            >
              {claim && step === "code" ? codeStep : accountStep}
            </m.div>
          </AnimatePresence>
        </div>
        {error && !(claim && step === "code") && (
          <p role="alert" className="text-center text-sm text-balance text-destructive">
            {error}
          </p>
        )}
      </m.form>
    </main>
  );
};
