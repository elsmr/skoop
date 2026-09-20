import { ArrowLeft, Check, Loader2, Tv } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { login } from "@/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { m as msg } from "@/paraglide/messages";
import type { DeviceView } from "@skoop/api";

type Props = { code: string; onClose: () => void };

// Crockford base32 as typed by a person: case, dashes and the look-alikes
// the daemon folds (I/L → 1, O → 0), shown as XXXX-XXXX while typing.
const clean = (raw: string) =>
  raw
    .toUpperCase()
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0")
    .replace(/[^0-9A-Z]/g, "")
    .slice(0, 8);
const isDevice = (x: unknown): x is DeviceView =>
  typeof x === "object" &&
  x !== null &&
  "client" in x &&
  typeof x.client === "string" &&
  "code" in x &&
  typeof x.code === "string";
const pretty = (code: string) => (code.length > 4 ? `${code.slice(0, 4)}-${code.slice(4)}` : code);

type Step = { kind: "typing" } | { kind: "found"; device: DeviceView } | { kind: "done"; approved: boolean };

// A TV shows a code; the person signed in here types it and the TV signs
// in as them. Both calls need the login session rather than the app's
// tokens, so a 401 means going through /login again and coming back.
export const ActivatePage = ({ code: initial, onClose }: Props) => {
  const [code, setCode] = useState(clean(initial));
  const [step, setStep] = useState<Step>({ kind: "typing" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const call = async (res: Promise<Response>): Promise<Response | undefined> => {
    setBusy(true);
    setError(undefined);
    const r = await res.catch(() => undefined);
    setBusy(false);
    if (r?.status === 401) return login();
    if (!r) setError(msg.daemon_did_not_answer());
    return r;
  };

  const look = async () => {
    const r = await call(fetch(`/oauth/device?code=${code}`));
    if (!r) return;
    if (r.status === 404) return setError(msg.no_tv_waiting());
    const body: unknown = r.ok ? await r.json().catch(() => undefined) : undefined;
    if (!isDevice(body)) return setError(msg.unexpected_answer({ status: r.status }));
    setStep({ kind: "found", device: body });
  };

  const decide = async (approve: boolean) => {
    const r = await call(
      fetch("/oauth/device", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code, approve }),
      }),
    );
    if (!r) return;
    if (r.status === 404) {
      setStep({ kind: "typing" });
      return setError(msg.code_expired());
    }
    if (!r.ok) return setError(msg.unexpected_answer({ status: r.status }));
    setStep({ kind: "done", approved: approve });
  };

  return (
    <>
      <div className="sticky top-0 z-30 border-b bg-background/55 glass">
        <div className="mx-auto flex h-12 max-w-5xl items-center gap-2 px-4 sm:px-6">
          <Button size="sm" variant="ghost" className="-ml-2 gap-1.5 text-muted-foreground" onClick={onClose}>
            <ArrowLeft aria-hidden className="size-4" /> {msg.library()}
          </Button>
          <span className="text-sm font-medium">{msg.sign_in_a_tv_title()}</span>
        </div>
      </div>

      <main id="main" className="mx-auto max-w-md px-4 pb-16 pt-10 sm:px-6" tabIndex={-1}>
        {step.kind === "typing" && (
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (code.length === 8) void look();
            }}
          >
            <p className="text-sm text-muted-foreground">{msg.activate_intro()}</p>
            <label htmlFor="activate-code" className="sr-only">
              {msg.code_from_the_tv()}
            </label>
            <Input
              ref={input}
              id="activate-code"
              value={pretty(code)}
              onChange={(e) => setCode(clean(e.target.value))}
              placeholder="XXXX-XXXX"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              className="h-12 text-center font-mono text-2xl tracking-[0.2em]"
            />
            <Button type="submit" className="w-full" disabled={busy || code.length < 8}>
              {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : msg.continue()}
            </Button>
          </form>
        )}
        {step.kind === "found" && (
          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-md border p-4">
              <Tv aria-hidden className="size-6 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <div className="font-medium">{step.device.client}</div>
                <div className="font-mono text-sm text-muted-foreground">{step.device.code}</div>
              </div>
            </div>
            <p className="text-sm text-muted-foreground">{msg.sign_this_tv_in()}</p>
            <div className="flex gap-2">
              <Button className="flex-1" disabled={busy} onClick={() => void decide(true)}>
                {busy ? <Loader2 aria-hidden className="size-4 animate-spin" /> : msg.sign_in()}
              </Button>
              <Button variant="outline" disabled={busy} onClick={() => void decide(false)}>
                {msg.decline()}
              </Button>
            </div>
          </div>
        )}
        {step.kind === "done" && (
          <div className="space-y-4 text-center">
            <Check aria-hidden className="mx-auto size-8 text-primary" />
            <p className="text-sm">{step.approved ? msg.tv_signed_in() : msg.tv_declined()}</p>
            <Button variant="outline" onClick={onClose}>
              {msg.back_to_the_library()}
            </Button>
          </div>
        )}
        {error && (
          <p role="alert" className="mt-4 text-sm text-destructive">
            {error}
          </p>
        )}
      </main>
    </>
  );
};
