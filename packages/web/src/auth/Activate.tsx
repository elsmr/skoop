import { attemptAsync, parseJson } from "@skoop/std/result";
import { Check, Tv } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import { toast, Button, Field, Input, Screen } from "@skoop/ui";
import { Link, useLocation } from "wouter";
import { login } from "@/auth/session";
import { CODE_LENGTH, CodeCells, CodeInput, normalizeCode, type Verdict } from "@/auth/CodeInput";
import { settingsPath } from "@/settings/Settings";
import { m as msg } from "@/paraglide/messages";
import { ACTIVATE } from "@/routes";
import type { DeviceView } from "@skoop/contract";
import { useLive } from "@/api/status";

type Props = { code: string; onClose: () => void };

const isDevice = (x: unknown): x is DeviceView =>
  typeof x === "object" &&
  x !== null &&
  "client" in x &&
  typeof x.client === "string" &&
  "code" in x &&
  typeof x.code === "string";
type Step = { kind: "typing" } | { kind: "found"; device: DeviceView } | { kind: "done"; approved: boolean };

// A TV shows a code; the person signed in here types it and the TV signs
// in as them. Both calls need the login session rather than the app's
// tokens, so a 401 means going through /login again and coming back.
export const ActivatePage = ({ code: initial, onClose }: Props) => {
  const [code, setCode] = useState(normalizeCode(initial));
  const [step, setStep] = useState<Step>({ kind: "typing" });
  // Opened with a whole code (the TV's QR link), it is looked up at once.
  const [busy, setBusy] = useState(() => normalizeCode(initial).length === CODE_LENGTH);
  const [error, setError] = useState<string | undefined>(undefined);
  // What the person will call the TV; the TV's own suggestion until edited.
  const [name, setName] = useState("");
  const [shakes, setShakes] = useState(0);
  const verdict: Verdict = busy ? "checking" : error && step.kind === "typing" ? "bad" : "typing";
  // A prompt from the daemon lands a partial code while the page is open;
  // a decision in progress is left alone.
  const [landed, setLanded] = useState(initial);
  if (initial !== landed) {
    setLanded(initial);
    const next = normalizeCode(initial);
    if (next && step.kind !== "found") {
      setCode(next);
      setError(undefined);
      setStep({ kind: "typing" });
    }
  }

  const start = () => {
    setBusy(true);
    setError(undefined);
  };
  const call = async (res: Promise<Response>): Promise<Response | undefined> => {
    const r = await attemptAsync("activate", res).unwrapOr(undefined);
    setBusy(false);
    if (r?.status === 401) return login();
    if (!r) setError(msg.daemon_did_not_answer());
    return r;
  };

  const look = async (value: string) => {
    const r = await call(fetch(`/oauth/device?code=${value}`));
    if (!r) return;
    if (r.status === 404) {
      setShakes((n) => n + 1);
      return setError(msg.no_tv_waiting());
    }
    const body = r.ok
      ? await attemptAsync("activate", r.text())
          .andThen((text) => parseJson(text))
          .unwrapOr(undefined)
      : undefined;
    if (!isDevice(body)) return setError(msg.unexpected_answer({ status: r.status }));
    setName(body.device?.name ?? "");
    setStep({ kind: "found", device: body });
  };
  // A full code looks itself up, typed or opened with; a wrong one clears the
  // moment the next symbol is typed.
  const type = (v: string) => {
    setError(undefined);
    setCode(v);
    if (step.kind === "typing" && v.length === CODE_LENGTH && !busy) {
      start();
      void look(v);
    }
  };
  const onOpen = useEffectEvent(() => {
    if (busy) void look(code);
  });
  // oxlint-disable-next-line react/set-state-in-effect -- look sets state only once its fetch answers
  useEffect(() => onOpen(), []);

  // `shown`: the code on the page. The one in state may since be the part of it the daemon's prompt carries.
  const decide = async (shown: string, approve: boolean) => {
    start();
    const r = await call(
      fetch("/oauth/device", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ code: shown, approve, ...(approve && name.trim() ? { name: name.trim() } : {}) }),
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
    <Screen back={msg.library()} onClose={onClose} title={msg.sign_in_a_tv_title()} className="max-w-md pt-10">
      {step.kind === "typing" && (
        <div className="space-y-6">
          <p className="text-body text-muted-foreground">
            {initial && normalizeCode(initial).length < CODE_LENGTH ? msg.finish_code_from_tv() : msg.activate_intro()}
          </p>
          <CodeInput
            value={code}
            verdict={verdict}
            shakes={shakes}
            onChange={type}
            label={msg.code_from_the_tv()}
            onSubmit={() => (start(), void look(code))}
          />
          <p className="text-body text-muted-foreground">
            <Link href={settingsPath("devices")} className="underline underline-offset-2">
              {msg.tvs_signed_in_as_you()}
            </Link>
          </p>
        </div>
      )}
      {step.kind === "found" && (
        <div className="space-y-5">
          <CodeCells value={normalizeCode(step.device.code)} small />
          <div className="flex items-center gap-3 rounded-md border p-4">
            <Tv aria-hidden className="size-6 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <div className="truncate font-medium">{step.device.device?.name ?? step.device.client}</div>
              <div className="truncate text-meta text-muted-foreground">
                {step.device.device?.model ?? step.device.client}
              </div>
            </div>
          </div>
          {step.device.device && (
            <Field label={msg.device_name()} htmlFor="device-name">
              <Input
                id="device-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={64}
                autoComplete="off"
              />
            </Field>
          )}
          <p className="text-body text-muted-foreground">{msg.sign_this_tv_in()}</p>
          <p className="text-body text-muted-foreground">{msg.only_your_own_tv()}</p>
          <div className="flex gap-2">
            <Button className="flex-1" loading={busy} onClick={() => void decide(step.device.code, true)}>
              {msg.sign_in()}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void decide(step.device.code, false)}>
              {msg.decline()}
            </Button>
          </div>
        </div>
      )}
      {step.kind === "done" && (
        <div className="space-y-4 text-center">
          <Check aria-hidden className="mx-auto size-8 text-primary" />
          <p className="text-body">{step.approved ? msg.tv_signed_in() : msg.tv_declined()}</p>
          <div className="flex justify-center gap-2">
            {step.approved && (
              <Button asChild>
                <Link href={settingsPath("devices")}>
                  <Tv aria-hidden className="size-4" /> {msg.devices()}
                </Link>
              </Button>
            )}
            <Button variant="outline" onClick={onClose}>
              {msg.back_to_the_library()}
            </Button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-4 text-body text-destructive">
          {error}
        </p>
      )}
    </Screen>
  );
};

// A TV asked for a code: offer to finish it here. The daemon sends six of
// the eight symbols; the last two are read off the TV, so the prompt alone
// cannot sign anything in. On /activate already, the code just lands.
export const useDeviceSignIn = () => {
  const [path, navigate] = useLocation();
  const asked = useLive((s) => s.device);
  const onAsk = useEffectEvent((d: NonNullable<typeof asked>) => {
    const to = `${ACTIVATE}?code=${d.code}`;
    if (path === ACTIVATE) return navigate(to, { replace: true });
    toast(msg.tv_wants_to_sign_in({ name: d.device?.name ?? msg.a_tv() }), {
      id: `device-${d.code}`,
      description: d.device?.model,
      duration: 60_000, // token-exempt: how long the toast stays, not motion
      action: { label: msg.sign_in(), onClick: () => navigate(to) },
    });
  });
  useEffect(() => {
    if (asked) onAsk(asked);
  }, [asked]);
};
