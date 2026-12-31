import { Trash2 } from "lucide-react";
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Check, SettingsPatch, SettingsView, SettingView } from "@skoop/contract";
import {
  Button,
  cn,
  ConfirmDialog,
  Disclosure,
  DisclosureContent,
  DisclosureTrigger,
  Field,
  Input,
  Locked,
  Select,
  Skeleton,
  Sortable,
  SortableItem,
  SortableMove,
  Spinner,
  StatusIcon,
  Switch,
  toast,
} from "@skoop/ui";
import type { Failure } from "@skoop/std/result";
import { checkService, settings } from "@/api/settings";
import { me } from "@/api/users";
import { shellServer } from "@/player/native";
import { m as msg } from "@/paraglide/messages";
import { Help } from "@/shared/Help";
import { useFetched } from "@/shared/hooks";
import type { Saving } from "./cutoff";
import { PathInput } from "./PathInput";

// Settings by the key config.toml has for them. A page is a <SettingsPage> around one
// <SettingsForm> per group that is saved together, with a <Setting> per key in it.

type Store = { all: SettingView[]; of: (key: string) => SettingView; put: (view: SettingsView) => void };
const StoreContext = createContext<Store | undefined>(undefined);

type Form = {
  value: (key: string) => unknown;
  // "" is the way back to the default.
  set: (key: string, value: unknown) => void;
  error?: { key?: string; why: string };
  // A field says it is there, until what it returns is called.
  shows: (key: string) => () => void;
  // The field with the key that saving tries, and how that went.
  tries?: { key: string; tried?: Tried };
};
const FormContext = createContext<Form>({ value: () => undefined, set: () => {}, shows: () => () => {} });

// A key with a name in it, like titles.tt0000001.quality, is listed only once it is set.
const unset = (key: string): SettingView => ({
  key,
  source: "default",
  locked: false,
  secret: false,
  set: false,
  restart: false,
  pending: false,
});
const NONE: Store = { all: [], of: unset, put: () => {} };

export const SettingsPage = ({ lede, children }: { lede?: string; children: ReactNode }) => {
  const [view, put] = useFetched(() => settings.get());
  if (!view) return <Skeleton className="h-40" />;
  const of = (key: string) => view.settings.find((s) => s.key === key) ?? unset(key);
  return (
    <StoreContext value={{ all: view.settings, of, put }}>
      <div className="space-y-8">
        {lede && <p className="text-body text-muted-foreground">{lede}</p>}
        {children}
      </div>
    </StoreContext>
  );
};
export const useStore = () => useContext(StoreContext) ?? NONE;

// What is typed, as it is saved. A password may start or end in a space; nothing else means to.
const typed = (key: string, value: unknown): unknown => {
  if (Array.isArray(value)) return value.map((x) => (typeof x === "string" ? x.trim() : x)).filter((x) => x !== "");
  if (typeof value !== "string") return value;
  const text = key.endsWith(".pass") ? value : value.trim();
  return text === "" ? null : text;
};
export const changes = (drafts: Record<string, unknown>, of: Store["of"]): SettingsPatch =>
  Object.fromEntries(
    Object.entries(drafts)
      .map(([key, draft]) => [key, typed(key, draft)] as const)
      .filter(([key, value]) => {
        const saved = of(key);
        // An emptied secret field is one left alone; Remove takes a secret away.
        if (value === null) return !saved.secret && saved.source !== "default";
        return saved.secret || JSON.stringify(value) !== JSON.stringify(saved.value);
      }),
  );

// Why the daemon refused, in this page's words where it speaks of config.toml.
const refusal = ({ code, message, params }: Failure, secret: "again" | undefined) => {
  const why = message.replace(`${params?.key}: `, "");
  if (code === "setting_locked") {
    const where = String(params?.where);
    return lockedBy({ source: where.startsWith("SKOOP_") ? "env" : "config", where });
  }
  if (secret) return msg.setting_secret_again();
  if (code === "provider_misnamed") return msg.provider_misnamed({ itself: params?.itself ?? "" });
  if (why.includes("set allow_http")) return msg.provider_issuer_http();
  return why === "missing" ? msg.setting_missing() : why;
};

type Service = {
  // As /api/health calls it.
  id: string;
  name: string;
  // Said when it refuses what was saved.
  refused?: string;
};

// How trying a key went. "warn": it could not be tried.
export type Tried = { status: "busy" | "ok" | "warn" | "bad"; text: string };
const triedAt = ({ name, refused }: Service, check: Check | "busy"): Tried =>
  check === "busy"
    ? { status: "busy", text: msg.service_trying({ name }) }
    : check.ok === true
      ? { status: "ok", text: msg.service_works({ name }) }
      : check.code === "key_refused"
        ? { status: "bad", text: refused ?? msg.service_refused({ name }) }
        : { status: "warn", text: msg.service_failed({ name, detail: check.detail ?? "" }) };

// The input of a key, with how trying it went at its right. Screen readers are told; others see an icon,
// which says what went wrong when it is pointed at, focused or tapped.
export const KeyInput = ({
  tried,
  className,
  "aria-describedby": describedBy,
  "aria-invalid": invalid,
  ...input
}: ComponentProps<typeof Input> & { tried?: Tried }) => {
  const id = useId();
  const wrong = tried?.status === "bad" || tried?.status === "warn" ? tried : undefined;
  return (
    <div className="relative">
      <Input
        type="password"
        autoComplete="new-password"
        spellCheck={false}
        {...input}
        aria-describedby={[describedBy, wrong && id].filter(Boolean).join(" ") || undefined}
        aria-invalid={wrong?.status === "bad" || invalid}
        className={cn(className, tried && "pr-10")}
      />
      <span className="absolute inset-y-0 right-3 flex items-center">
        {/* Always there, so that a screen reader hears it change. */}
        <span role="status" className="sr-only">
          {!wrong && tried?.text}
        </span>
        {tried?.status === "busy" && <Spinner className="text-muted-foreground" />}
        {tried?.status === "ok" && <StatusIcon status="ok" />}
        {wrong && (
          <>
            <span id={id} role="alert" className="sr-only">
              {wrong.text}
            </span>
            <Help label={msg.why_it_failed()} side="top" icon={<StatusIcon status={wrong.status} />}>
              <p className="max-w-64 wrap-anywhere">{wrong.text}</p>
            </Help>
          </>
        )}
      </span>
    </div>
  );
};

type Question = { title: string; description: ReactNode; confirm: string; icon?: ReactNode };

// Who is saving, for what a change may do to them; nothing until that is known.
export const useSaving = (): Saving | undefined => {
  const [who] = useFetched(() => me.get());
  const [link] = useFetched(() => me.provider());
  const [server] = useFetched(() => shellServer().map((s) => ({ app: s?.local === true })));
  return who && link && server && { name: who.name, link, app: server.app };
};

// The question to ask about a change with `risks`; none without.
export const risksOf = (risks: string[]): Question | undefined =>
  risks.length === 0
    ? undefined
    : {
        title: msg.risk_title(),
        description: risks.map((r) => (
          <span key={r} className="mb-2 block last:mb-0">
            {r}
          </span>
        )),
        confirm: msg.save_anyway(),
      };

// Fields saved together. Save shows once something changed. With a `service`,
// saving tries it, and the first secret in `clears` shows how that went. `clears`
// are the keys Remove takes away at once. `ask` says what to have confirmed
// before a change is saved, if anything.
export const SettingsForm = ({
  title,
  heading = true,
  about,
  service,
  clears = [],
  removing,
  ask,
  children,
}: {
  title?: string;
  // Off where the title is on the page already: the form then only has it as its name.
  heading?: boolean;
  about?: ReactNode;
  service?: Service;
  clears?: string[];
  // Asked before Remove does it, with what `ask` says about that.
  removing?: Pick<Question, "title" | "description">;
  ask?: (patch: SettingsPatch) => Question | undefined;
  children: ReactNode;
}) => {
  const { of, put } = useStore();
  const [drafts, setDrafts] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Form["error"]>();
  const [check, setCheck] = useState<Check | "busy">();
  const [question, setQuestion] = useState<Question & { yes: () => void }>();
  const [shown, setShown] = useState<readonly string[]>([]);
  const shows = useCallback((key: string) => {
    setShown((all) => [...all, key]);
    return () => setShown((all) => all.toSpliced(all.indexOf(key), 1));
  }, []);
  const id = useId();
  // How trying a key went is said only while nothing was typed or saved since.
  const turn = useRef(0);
  const patch = changes(drafts, of);
  const keys = Object.keys(patch);
  const removable = clears.some((k) => of(k).source === "web") && !clears.some((k) => of(k).locked);
  const tried = service && clears.find((k) => of(k).secret);
  const tries = tried === undefined ? undefined : { key: tried, tried: service && check && triedAt(service, check) };
  const value = (key: string) => (Object.hasOwn(drafts, key) ? drafts[key] : of(key).value);
  const set = (key: string, next: unknown) => {
    turn.current += 1;
    setDrafts((d) => ({ ...d, [key]: next }));
    setError(undefined);
    setCheck(undefined);
  };
  const save = async (next: SettingsPatch, trying: boolean, unchecked = false) => {
    turn.current += 1;
    const mine = turn.current;
    setBusy(true);
    setError(undefined);
    const saved = await settings.set(next, unchecked);
    setBusy(false);
    if (saved.isErr()) {
      const { code, params } = saved.error;
      const key = typeof params?.key === "string" ? params.key : undefined;
      if (code === "provider_unreachable")
        setQuestion({
          title: msg.provider_silent_q(),
          description: msg.provider_silent({ why: params?.why ?? "" }),
          confirm: msg.save_anyway(),
          yes: () => void save(next, trying, true),
        });
      else {
        // Set, and yet refused without being sent: what it is for has moved.
        const again = key !== undefined && of(key).secret && of(key).set && !(key in next);
        // A list names the entry too: daemon.origins.0.
        setError({ key: key?.replace(/\.\d+$/, ""), why: refusal(saved.error, again ? "again" : undefined) });
      }
      return;
    }
    put(saved.value);
    // Not what was typed while it was being saved.
    setDrafts((now) => Object.fromEntries(Object.entries(now).filter(([k, x]) => x !== drafts[k])));
    setCheck(undefined);
    if (!service || !trying) {
      const waits = saved.value.settings.some((s) => s.pending && s.key in next);
      toast.success(waits ? msg.setting_saved_restart() : msg.setting_saved());
      return;
    }
    if (turn.current !== mine) return;
    setCheck("busy");
    const checked = await checkService(service.id).match(
      (c) => c,
      (f): Check => ({ name: service.id, ok: false, detail: f.message }),
    );
    if (turn.current === mine) setCheck(checked);
  };
  const askToRemove = () => {
    const none = Object.fromEntries(clears.map((k) => [k, null]));
    setQuestion({
      title: removing?.title ?? msg.setting_remove_q({ name: title ?? "" }),
      description: (
        <>
          <span className="mb-2 block last:mb-0">{removing?.description ?? msg.setting_remove_hint()}</span>
          {ask?.(none)?.description}
        </>
      ),
      confirm: msg.remove(),
      icon: <Trash2 />,
      yes: () => void save(none, false),
    });
  };
  return (
    <FormContext value={{ value, set, error, shows, tries }}>
      <form
        aria-labelledby={title !== undefined && heading ? id : undefined}
        aria-label={heading ? undefined : title}
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (keys.length === 0 || busy) return;
          const asked = ask?.(patch);
          if (asked) setQuestion({ ...asked, yes: () => void save(patch, true) });
          else void save(patch, true);
        }}
      >
        {question && (
          <ConfirmDialog
            open
            onOpenChange={(open) => !open && setQuestion(undefined)}
            icon={question.icon}
            title={question.title}
            description={question.description}
            cancel={msg.cancel()}
            confirm={question.confirm}
            onConfirm={question.yes}
          />
        )}
        {title !== undefined && heading && (
          <div>
            <h3 id={id} className="text-body font-medium">
              {title}
            </h3>
            {about && <p className="mt-0.5 text-meta text-muted-foreground">{about}</p>}
          </div>
        )}
        {children}
        {error && !(error.key !== undefined && shown.includes(error.key)) && (
          <p role="alert" className="text-meta text-destructive">
            {error.why}
          </p>
        )}
        {(keys.length > 0 || removable) && (
          <div className="flex items-center justify-end gap-2">
            {keys.some((k) => of(k).restart) && (
              <span className="mr-auto text-2xs text-muted-foreground">{msg.setting_restart()}</span>
            )}
            {removable && (
              <Button variant="ghost" size="sm" disabled={busy} onClick={askToRemove}>
                {msg.remove()}
              </Button>
            )}
            {keys.length > 0 && (
              <Button type="submit" size="sm" loading={busy}>
                {service ? msg.test_and_save() : msg.save()}
              </Button>
            )}
          </div>
        )}
      </form>
    </FormContext>
  );
};

// What few people change. Opens by itself when a save was refused, since the field may be in here.
export const Advanced = ({ children }: { children: ReactNode }) => {
  const [open, setOpen] = useState(false);
  const { error } = useContext(FormContext);
  const [seen, setSeen] = useState(error);
  if (error !== seen) {
    setSeen(error);
    if (error?.key !== undefined) setOpen(true);
  }
  return (
    <Disclosure open={open} onOpenChange={setOpen}>
      <DisclosureTrigger>{msg.ix_advanced()}</DisclosureTrigger>
      <DisclosureContent className="space-y-4 pt-4">{children}</DisclosureContent>
    </Disclosure>
  );
};

type Control = {
  id: string;
  value: unknown;
  set: (value: unknown) => void;
  locked: boolean;
  describedBy?: string;
  invalid: boolean;
};
type As =
  | { as?: "text"; placeholder?: string; mono?: boolean }
  | { as: "date" }
  | { as: "number"; unit?: string; step?: number | "any"; placeholder?: string }
  | { as: "switch" }
  | { as: "choice"; options: readonly { value: string; label: string }[] }
  // One per line.
  | { as: "lines"; placeholder?: string }
  | { as: "path"; placeholder?: string }
  | { as: "own"; children: (c: Control) => ReactNode };

export const text = (x: unknown) => (typeof x === "string" || typeof x === "number" ? String(x) : "");
export const texts = (x: unknown) => (Array.isArray(x) ? x.map(String) : []);

// What is typed stays as typed while it means the value: 1.0 on the way to 1.05.
export const NumberInput = ({
  value,
  onValue,
  ...input
}: Pick<ComponentProps<typeof Input>, "id" | "step" | "readOnly" | "placeholder" | "aria-label"> & {
  value: unknown;
  onValue: (value: number | "") => void;
}) => {
  const [typing, setTyping] = useState("");
  return (
    <Input
      {...input}
      type="number"
      min={0}
      value={typing !== "" && Number(typing) === value ? typing : text(value)}
      onChange={(e) => {
        setTyping(e.target.value);
        onValue(e.target.value === "" ? "" : Number(e.target.value));
      }}
      className="w-28"
    />
  );
};

const Body = ({ c, as, entry, label }: { c: Control; as: As; entry: SettingView; label: string }) => {
  const { tries } = useContext(FormContext);
  const shared = { id: c.id, "aria-describedby": c.describedBy, "aria-invalid": c.invalid || undefined };
  const fallback = text(entry.default);
  switch (as.as) {
    case "switch":
      return (
        <Switch
          id={c.id}
          label={label}
          checked={c.value === true}
          disabled={c.locked}
          describedBy={c.describedBy}
          onChange={c.set}
        />
      );
    case "choice":
      return (
        <Select
          {...shared}
          value={text(c.value ?? entry.default)}
          disabled={c.locked}
          onChange={(e) => c.set(e.target.value)}
        >
          {as.options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      );
    case "number":
      return (
        <div className="flex items-center gap-2">
          <NumberInput
            {...shared}
            step={as.step ?? 1}
            value={c.value}
            readOnly={c.locked}
            placeholder={as.placeholder ?? fallback}
            onValue={c.set}
          />
          {/* As wide with a unit as without, so that the fields of a page line up. */}
          <span className="w-14 text-meta text-muted-foreground">{as.unit}</span>
        </div>
      );
    case "date":
      return (
        <Input
          {...shared}
          type="date"
          value={text(c.value)}
          readOnly={c.locked}
          onChange={(e) => c.set(e.target.value)}
        />
      );
    case "lines":
      return (
        <textarea
          {...shared}
          value={texts(c.value).join("\n")}
          readOnly={c.locked}
          rows={Math.max(2, texts(c.value).length + 1)}
          spellCheck={false}
          placeholder={as.placeholder}
          onChange={(e) => c.set(e.target.value === "" ? "" : e.target.value.split("\n"))}
          className="w-full resize-y rounded-lg border border-input bg-background px-3 py-2 text-body outline-none placeholder:text-muted-foreground read-only:text-muted-foreground focus-visible:border-ring focus-visible:inset-ring-1 focus-visible:inset-ring-ring pointer-coarse:text-field"
        />
      );
    case "path":
      return (
        <PathInput
          label={label}
          describedBy={c.describedBy}
          value={text(c.value)}
          readOnly={c.locked}
          placeholder={as.placeholder ?? fallback}
          onChange={c.set}
        />
      );
    case "own":
      return as.children(c);
    default:
      if (entry.secret)
        return (
          <KeyInput
            {...shared}
            tried={tries?.key === entry.key ? tries.tried : undefined}
            value={text(c.value)}
            readOnly={c.locked}
            placeholder={entry.set ? msg.setting_secret_saved() : (as.placeholder ?? fallback)}
            onChange={(e) => c.set(e.target.value)}
          />
        );
      return (
        <Input
          {...shared}
          autoComplete="off"
          spellCheck={false}
          value={text(c.value)}
          readOnly={c.locked}
          placeholder={as.placeholder ?? fallback}
          onChange={(e) => c.set(e.target.value)}
          className={as.mono ? "font-mono text-meta" : undefined}
        />
      );
  }
};

export const lockedBy = ({ source, where }: Pick<SettingView, "source" | "where">) =>
  source === "env" ? msg.setting_locked_env({ where: where ?? "" }) : msg.setting_locked_file();

// One setting, whichever it is: its value, a lock in place of the way to change
// it (`lock` says why, if not the usual), a saved secret that is never shown,
// whether a change waits for a restart, and why it was refused (`wrong`, where
// the daemon would only quote its own rule).
export const Setting = ({
  k,
  label,
  hint,
  lock,
  wrong,
  ...as
}: { k: string; label: string; hint?: ReactNode; lock?: string; wrong?: string } & As) => {
  const id = useId();
  const entry = useStore().of(k);
  const { value, set, error, shows } = useContext(FormContext);
  useLayoutEffect(() => shows(k), [shows, k]);
  const why = error?.key === k ? (wrong ?? error.why) : undefined;
  const note = `${id}-note`;
  const noted = why !== undefined || entry.pending;
  const c = {
    id,
    value: value(k),
    set: (next: unknown) => set(k, next),
    locked: entry.locked,
    describedBy: noted ? note : undefined,
    invalid: why !== undefined,
  };
  const inline = as.as === "switch" || as.as === "number";
  return (
    <div>
      <Field label={label} hint={hint} htmlFor={as.as === "path" ? undefined : id} inline={inline}>
        <div className="flex items-start gap-2">
          <div className={inline ? undefined : "min-w-0 flex-1"}>
            <Body c={c} as={as} entry={entry} label={label} />
          </div>
          {entry.locked && (
            <Locked tip={lock ?? lockedBy(entry)} label={lock ?? lockedBy(entry)} size={inline ? "sm" : "default"} />
          )}
        </div>
      </Field>
      {noted && (
        <p
          id={note}
          role={why === undefined ? undefined : "alert"}
          className={why === undefined ? "mt-1 text-2xs text-muted-foreground" : "mt-1 text-2xs text-destructive"}
        >
          {why ?? msg.setting_pending()}
        </p>
      )}
    </div>
  );
};

// Some of `all`, in the order they are asked; the ones left out are not used.
export const OrderSetting = ({
  k,
  label,
  hint,
  all,
}: {
  k: string;
  label: string;
  hint?: string;
  all: Record<string, string>;
}) => (
  <Setting k={k} label={label} hint={hint} as="own">
    {({ value, set, locked }) => {
      const on = texts(value).filter((x) => Object.hasOwn(all, x));
      const row = (x: string, moves?: ReactNode) => (
        <>
          <span className={moves ? "flex-1" : "flex-1 text-muted-foreground"}>{all[x]}</span>
          {moves}
          <Switch
            label={msg.setting_use({ name: all[x] ?? x })}
            checked={on.includes(x)}
            onChange={(use) => set(use ? [...on, x] : on.filter((o) => o !== x))}
          />
        </>
      );
      if (locked) return <p className="text-body text-muted-foreground">{on.map((x) => all[x]).join(", ")}</p>;
      return (
        <>
          <Sortable
            label={label}
            values={on}
            onValuesChange={set}
            announce={(x, position, count) => msg.rating_position({ name: all[x] ?? x, position, count })}
          >
            {(x) => (
              <SortableItem value={x}>
                {row(
                  x,
                  <>
                    <SortableMove direction="back" label={msg.rating_move_up({ name: all[x] ?? x })} />
                    <SortableMove direction="forward" label={msg.rating_move_down({ name: all[x] ?? x })} />
                  </>,
                )}
              </SortableItem>
            )}
          </Sortable>
          {on.length < Object.keys(all).length && (
            <ul className="mt-1 flex flex-col gap-1">
              {Object.keys(all)
                .filter((x) => !on.includes(x))
                .map((x) => (
                  <li key={x} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-body">
                    {row(x)}
                  </li>
                ))}
            </ul>
          )}
        </>
      );
    }}
  </Setting>
);

export const Away = ({ href, children }: { href: string; children: string }) => (
  <a href={href} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">
    {children}
  </a>
);
