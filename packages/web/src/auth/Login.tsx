import { attemptAsync, okAsync, parseJson } from "@skoop/std/result";
import type { OAuthStatus } from "@skoop/contract";
import { Check, CircleHelp, Loader2 } from "lucide-react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import { Popover } from "radix-ui";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { CODE_LENGTH, CodeInput, normalizeCode, type Verdict } from "@/auth/CodeInput";
import { Logo, Wordmark } from "@/shared/Logo";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { cap } from "@/shared/format";
import { m as msg } from "@/paraglide/messages";
import { desktop, type FoundServer, foundServers, shell, shellServer } from "@/player/native";
import { WELCOME } from "@/routes";

// The authorization server's login page. It sets the daemon's session
// cookie, then sends the browser back to the /oauth/authorize URL it came
// from (or starts a fresh authorization). While the install has no owner,
// the same page claims it: the setup code the daemon printed is checked
// first, then the owner account is created.
const isStatus = (x: unknown): x is OAuthStatus =>
  typeof x === "object" && x !== null && "claimable" in x && typeof x.claimable === "boolean" && "user" in x;

const post = (path: string, body: unknown): Promise<{ status: number; message: string } | undefined> =>
  attemptAsync(
    "login",
    fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
  )
    .andThen((res) => attemptAsync("login", res.text()).map((text) => ({ res, text })))
    .match(
      ({ res, text }) => {
        if (res.ok) return undefined;
        const said = parseJson<{ error?: string } | null>(text)
          .map((data) => data?.error)
          .unwrapOr(undefined);
        return { status: res.status, message: said ?? `${res.status} ${res.statusText}` };
      },
      () => ({ status: 0, message: msg.daemon_not_reachable() }),
    );

// Server messages are lowercase sentences; the page speaks in sentence case.

// Every place the setup code turns up. A popover rather than a tooltip so a
// tap opens it too; hover is wired by hand because Radix popovers only click.
const codeSources = [
  { where: msg.code_source_server, how: <code>skoop claim</code> },
  { where: msg.code_source_docker, how: <code>docker exec -it skoop skoop claim</code> },
  {
    where: msg.code_source_logs,
    how: (
      <>
        <code>skoop daemon logs</code> {msg.or()} <code>docker logs skoop</code>
      </>
    ),
  },
];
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
          onPointerEnter={enter}
          onPointerLeave={leave}
          className="inline-flex items-center gap-1.5 rounded-md text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-[state=open]:text-foreground"
        >
          <CircleHelp className="size-4" /> {msg.where_is_the_code()}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          sideOffset={6}
          collisionPadding={12}
          onOpenAutoFocus={(e) => e.preventDefault()}
          // Closing after a hover would otherwise yank focus from the code input to the trigger.
          onCloseAutoFocus={(e) => e.preventDefault()}
          onPointerEnter={enter}
          onPointerLeave={leave}
          className="z-50 origin-(--radix-popover-content-transform-origin) animate-in rounded-md border border-white/10 bg-neutral-900 px-3 py-2 text-xs text-neutral-50 fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95"
        >
          <p className="mb-2 max-w-64 text-neutral-400">
            {msg.code_hint_before()} <code>skoop claim</code> {msg.code_hint_after()}
          </p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            {codeSources.map(({ where, how }) => (
              <div key={where()} className="contents">
                <dt className="text-neutral-400">{where()}</dt>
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

// On the desktop app's own fresh server, when the network has other Skoop
// servers: those, and the connect page, kept out of the way.
const Elsewhere = () => {
  const [found, setFound] = useState<FoundServer[]>([]);
  useEffect(() => {
    void shellServer()
      .andThen((s) => (s?.local ? foundServers() : okAsync([])))
      .map(setFound);
  }, []);
  if (found.length === 0) return null;
  const link = "transition-colors outline-none hover:text-foreground focus-visible:text-foreground";
  return (
    <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground/60">
      {found.map((s) => (
        <button key={s.url} type="button" className={link} onClick={() => void shell("switch_server", { url: s.url })}>
          {msg.connect_to_instead({ name: s.name })}
        </button>
      ))}
      <button type="button" className={link} onClick={() => void shell("switch_server")}>
        {msg.connect_by_address()}
      </button>
    </div>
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

// `next`: where to go once signed in, when not where the user came from.
export const Login = ({ onDone }: { onDone: (next?: string) => void }) => {
  // The desktop app opens its own fresh server with the setup code in the
  // URL; app and server ship together, so only the account is asked for.
  const [welcome] = useState(() => desktop() !== undefined && new URLSearchParams(location.search).has("token"));
  const [status, setStatus] = useState<OAuthStatus>();
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState(normalizeCode(new URLSearchParams(location.search).get("token") ?? ""));
  const [verdict, setVerdict] = useState<Verdict>("typing");
  const [shakes, setShakes] = useState(0);
  const [step, setStep] = useState<Step>(welcome ? "account" : "code");
  const [dir, setDir] = useState(1);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // Rows stagger on first paint only; a step change just slides.
  const [entered, setEntered] = useState(false);
  const row = (i: number) => (entered ? spring : { ...spring, delay: 0.3 + i * 0.07 });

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
      setError(cap(err.message));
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

  // Signed in with nothing to claim, this page has no work; a code handed
  // over in the URL is checked as soon as the page knows it may claim.
  const onStatus = useEffectEvent((s: OAuthStatus) => {
    setStatus(s);
    if (s.user !== null && !s.claimable) onDone();
    else if (s.claimable && !welcome && verdict === "typing" && code.length === CODE_LENGTH) void check(code);
  });
  useEffect(() => {
    const live = { current: true };
    void attemptAsync(
      "login",
      fetch("/oauth/status").then((r) => r.text()),
    ).match(
      (text) => {
        if (!live.current) return;
        const x = parseJson(text).unwrapOr(undefined);
        return isStatus(x) ? onStatus(x) : setError(msg.unexpected_reply());
      },
      () => live.current && setError(msg.daemon_not_reachable()),
    );
    return () => {
      live.current = false;
    };
  }, []);

  // A full code is checked as it lands.
  const typed = (value: string) => {
    setCode(value);
    if (claim && verdict === "typing" && value.length === CODE_LENGTH) void check(value);
  };

  const done = status !== undefined && status.user !== null && !status.claimable;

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
    const claimWith = (token: string) => post("/oauth/claim", { token, name, password });
    const first = claim ? await claimWith(code) : await post("/oauth/login", { name, password });
    // The shell's code may have rotated since it opened this page; the shell
    // reads the current one, and that is tried once.
    const current =
      first?.status === 403 && claim && welcome
        ? await shellServer()
            .map((s) => s?.setupCode)
            .unwrapOr(undefined)
        : undefined;
    const err = current ? await claimWith(current) : first;
    setBusy(false);
    if (!err) return onDone(claim && welcome ? WELCOME : undefined);
    // The desktop app's own server never asks for its code; the button retries.
    if (welcome && err.status === 403) return setError(msg.account_not_created());
    // The code was accepted a moment ago; if it is refused now it rotated under us.
    if (claim && err.status === 403) back();
    setError(cap(err.message));
  };

  const heading = claim
    ? step === "code"
      ? msg.claim_this_skoop()
      : welcome
        ? msg.create_your_account()
        : msg.create_owner_account()
    : msg.welcome_back();
  const lede = claim
    ? step === "code"
      ? msg.claim_lede()
      : welcome
        ? msg.create_your_account_lede()
        : msg.owner_lede()
    : msg.sign_in_lede();

  const codeStep = (
    <>
      <m.div variants={rise} transition={row(0)}>
        <CodeInput value={code} verdict={verdict} shakes={shakes} onChange={typed} />
      </m.div>
      <m.div variants={rise} transition={row(1)} className="h-5 text-center text-sm text-muted-foreground">
        {verdict === "checking" && (
          <span className="inline-flex items-center gap-2">
            <Loader2 className="size-4 animate-spin" /> {msg.checking_the_code()}
          </span>
        )}
        {verdict === "ok" && (
          <span className="inline-flex items-center gap-2 text-success">
            <Check className="size-4" /> {msg.thats_the_one()}
          </span>
        )}
        {verdict === "typing" && (error ? <span className="text-destructive">{error}</span> : <WhereElse />)}
      </m.div>
    </>
  );
  const accountStep = (
    <>
      <m.div variants={rise} transition={row(0)}>
        <Input
          className={field}
          aria-label={msg.name()}
          placeholder={msg.name()}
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
          aria-label={msg.password()}
          type="password"
          placeholder={claim ? msg.password_min_8() : msg.password()}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete={claim ? "new-password" : "current-password"}
          minLength={claim ? 8 : undefined}
          required
        />
      </m.div>
      <m.div variants={rise} transition={row(2)}>
        <Button type="submit" size="lg" className="h-11 w-full text-base" loading={busy}>
          {claim ? (welcome ? msg.create_account() : msg.create_owner_account_button()) : msg.sign_in()}
        </Button>
      </m.div>
    </>
  );

  return (
    <main className="glow relative grid min-h-dvh place-items-center overflow-hidden p-6">
      <div data-tauri-drag-region className="absolute inset-x-0 top-0 hidden h-(--toolbar-h) macos:block" />
      <m.form
        initial="initial"
        animate="animate"
        variants={rise}
        transition={{ ...spring, delay: 0.1 }}
        onAnimationComplete={() => setEntered(true)}
        onSubmit={(e) => void submit(e)}
        className="w-full max-w-md space-y-7 rounded-3xl border bg-background/60 px-8 pt-10 pb-8 shadow-xl glass"
      >
        <div className="flex flex-col items-center gap-5 text-center">
          <Logo
            aria-hidden
            initial={{ opacity: 0, scale: 0.6, rotate: -20 }}
            animate={{ opacity: 1, scale: 1, rotate: 0 }}
            transition={{ type: "spring", stiffness: 260, damping: 18, delay: 0.15 }}
            className="size-20 drop-shadow-[0_12px_32px_oklch(0.5_0.2_22_/_50%)]"
          />
          <Wordmark className="-mt-2 text-3xl text-primary" />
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
      {claim && welcome && step === "account" && (
        <div className="absolute inset-x-0 bottom-6">
          <Elsewhere />
        </div>
      )}
    </main>
  );
};
