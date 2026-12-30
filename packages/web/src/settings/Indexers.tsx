import { Copy, Plus } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import { Button, cn, Field, IconButton, List, Locked, Skeleton, Switch, toast } from "@skoop/ui";
import type { RA } from "@skoop/std/result";
import { Help } from "@/shared/Help";
import { useFetched, useTask } from "@/shared/hooks";
import { m as msg } from "@/paraglide/messages";
import {
  briefly,
  type Draft,
  draftFrom,
  draftOf,
  IndexerEditor,
  isProwlarr,
  PAGE_ID,
  RefusedEditor,
  said as whyOf,
} from "./IndexerEditor";
import { KeyInput } from "./Setting";
import type { Check, IndexerSpec, IndexerView } from "@skoop/contract";
import { indexers } from "@/api/settings";

const linesOf = (text: string) => [
  ...new Set(
    text
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean),
  ),
];

// The Clipboard API is only there over https and on localhost, and many reach Skoop by its LAN address.
// It is handed the request rather than its answer: Safari wants the write to start in the click itself.
const copied = async (text: RA<string>): Promise<boolean> => {
  if (window.isSecureContext) {
    const blob = Promise.resolve(text).then((r) =>
      r.isOk() ? new Blob([r.value], { type: "text/plain" }) : Promise.reject(new Error(r.error.message)),
    );
    return navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]).then(
      () => true,
      () => false,
    );
  }
  const got = await text;
  if (got.isErr()) return false;
  const area = document.createElement("textarea");
  area.value = got.value;
  document.body.append(area);
  area.select();
  const done = document.execCommand("copy");
  area.remove();
  return done;
};

type State = "ok" | "warn" | "bad" | "checking" | "off";
const DOT: Record<State, string> = {
  ok: "bg-success",
  warn: "bg-warning",
  bad: "bg-destructive",
  checking: "animate-pulse bg-muted-foreground",
  off: "border border-muted-foreground",
};
const NAME: Record<State, () => string> = {
  ok: msg.ix_works,
  warn: msg.check_warning,
  bad: msg.state_failed,
  checking: msg.ix_checking,
  off: msg.ix_off,
};
const stateOf = (check: Check | undefined): State =>
  check === undefined ? "checking" : check.ok === true ? "ok" : check.ok === "warn" ? "warn" : "bad";

// One indexer on one line, which opens what there is to know and do about it. Only what is wrong gets words.
const Line = ({
  state,
  wrong,
  onOpen,
  children,
  control,
}: {
  state: State;
  wrong?: string;
  onOpen?: () => void;
  children: ReactNode;
  control?: ReactNode;
}) => (
  <li className="flex items-center gap-3">
    <button
      type="button"
      disabled={!onOpen}
      onClick={onOpen}
      className="flex min-h-11 min-w-0 flex-1 items-center gap-3 rounded-lg px-3 text-left text-body transition-colors outline-none enabled:hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", DOT[state])} />
      <span className={cn("min-w-0 flex-1 truncate", state === "off" && "text-muted-foreground")}>{children}</span>
      {wrong ? (
        <span className="max-w-3/5 shrink-0 truncate text-meta text-muted-foreground">{wrong}</span>
      ) : (
        <span className="sr-only">{NAME[state]()}</span>
      )}
    </button>
    {control && <span className="grid w-9 shrink-0 place-items-center pr-3 box-content">{control}</span>}
  </li>
);

const Row = ({
  x,
  onChange,
  onOpen,
}: {
  x: IndexerView;
  onChange: (now: Partial<IndexerView>) => void;
  onOpen: () => void;
}) => {
  const [busy, run] = useTask();
  // The daemon forgets its checks when it restarts, and has none of one that was off.
  const checkOnce = useEffectEvent(() => {
    if (x.enabled && !x.check)
      void indexers.test(x.name).match(
        (check) => onChange({ check }),
        (f) => onChange({ check: { name: x.name, ok: "warn", code: "indexer_unchecked", detail: f.message } }),
      );
  });
  useEffect(() => checkOnce(), [x.enabled]);
  return (
    <Line
      state={x.enabled ? stateOf(x.check) : "off"}
      wrong={x.enabled && x.check && x.check.ok !== true ? briefly(x.check) : undefined}
      onOpen={onOpen}
      control={
        x.source === "config" ? (
          <Locked tip={msg.setting_locked_file()} label={msg.name_locked({ name: x.name })} size="sm" />
        ) : (
          <Switch
            checked={x.enabled}
            disabled={busy}
            label={msg.name_enabled({ name: x.name })}
            onChange={() =>
              void run(
                () => indexers.update(x.name, { enabled: !x.enabled }),
                ({ enabled }) => onChange({ enabled }),
              )
            }
          />
        )
      }
    >
      {x.name}
    </Line>
  );
};

// A pasted line on its way: being asked while it has no `check`, else refused for the reason in it.
// `key`: what was given when it came without one.
type Pasted = { line: string; key?: string; check?: Check; spec?: IndexerSpec };
type Refused = Pasted & { check: Check };

export const withKey = (line: string, key: string) => {
  const [address = "", ...about] = line.split("#");
  const url = address.trim();
  return [`${url}${url.includes("?") ? "&" : "?"}${new URLSearchParams({ apikey: key })}`, ...about].join("#");
};
const addressOf = ({ line, key }: Pasted) => (key === undefined ? line : withKey(line, key));
const hostOf = (line: string) => (URL.canParse(line) ? new URL(line).host : line);
const asksKey = ({ key, check }: Pasted) =>
  check?.code === "indexer_needs_key" ||
  (key !== undefined && (!check || check.code === "indexer_refused" || check.code === "indexer_said"));
const whereKey = (line: string) =>
  /\/api\/v2\.0\/indexers\//.test(line)
    ? msg.ix_key_in_jackett()
    : isProwlarr(line)
      ? msg.ix_key_in_prowlarr()
      : msg.ix_api_key_hint();

// Asks once for the key that `lines`, all of one Jackett, Prowlarr or site, came without.
const KeyField = ({ lines, onKey }: { lines: Pasted[]; onKey: (key: string) => void }) => {
  const [key, setKey] = useState("");
  const id = useId();
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    const here = form.current;
    // Not away from what someone is typing in by now, nor from the first of several such fields.
    if (!document.activeElement?.matches("input, textarea")) here?.querySelector("input")?.focus();
    // Once every line has its answer the field goes, with the focus in it.
    return () => {
      const had = here?.contains(document.activeElement);
      // Strict mode runs this once with the field still there.
      queueMicrotask(() => had && !here?.isConnected && document.getElementById(PAGE_ID)?.focus());
    };
  }, []);
  const wanted = key.trim();
  const busy = lines.some((p) => !p.check);
  const given = lines.filter((p) => p.key === wanted);
  const refused = given.find((p) => p.check)?.check;
  const tried = refused
    ? ({ status: "bad", text: whyOf(refused) ?? msg.ix_brief_other() } as const)
    : given.length > 0
      ? ({ status: "busy", text: msg.ix_checking() } as const)
      : undefined;
  const line = lines[0]?.line ?? "";
  return (
    <form
      ref={form}
      className="pt-1 pr-3 pb-3 pl-8"
      onSubmit={(e) => {
        e.preventDefault();
        if (wanted && !busy) onKey(wanted);
      }}
    >
      <Field label={msg.ix_key_for({ host: hostOf(line) })} hint={whereKey(line)} htmlFor={id}>
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <KeyInput id={id} value={key} tried={tried} onChange={(e) => setKey(e.target.value)} />
          </div>
          <Button type="submit" size="sm" disabled={!wanted || busy}>
            {msg.add()}
          </Button>
        </div>
      </Field>
    </form>
  );
};

const SOURCES = [
  { from: msg.ix_from_site, how: msg.ix_from_site_how },
  { from: () => "Jackett", how: msg.ix_from_jackett_how },
  { from: () => "Prowlarr", how: msg.ix_from_prowlarr_how },
  { from: msg.ix_from_skoop, how: msg.ix_from_skoop_how },
];
export const IndexersHelp = () => (
  <Help label={msg.ix_which_address()}>
    <p className="mb-2 max-w-72 text-muted-foreground">{msg.ix_paste_hint()}</p>
    <dl className="grid max-w-72 grid-cols-[auto_1fr] gap-x-3 gap-y-1">
      {SOURCES.map(({ from, how }) => (
        <div key={from()} className="contents">
          <dt className="text-muted-foreground">{from()}</dt>
          <dd>{how()}</dd>
        </div>
      ))}
    </dl>
  </Help>
);

// `onList`: for a page around this one that goes by what is there, told when it loads or changes.
// Its title has IndexersHelp beside it.
export const IndexersTab = ({ onList }: { onList?: (list: IndexerView[]) => void }) => {
  const [list, setList] = useFetched(() => indexers.list());
  const onChanged = useEffectEvent((now: IndexerView[]) => onList?.(now));
  useEffect(() => {
    if (list) onChanged(list);
  }, [list]);
  const [open, setOpen] = useState<IndexerView>();
  const [refused, setRefused] = useState<Refused>();
  const [byHand, setByHand] = useState<{ draft: Draft; line: string }>();
  const [text, setText] = useState("");
  const [pasted, setPasted] = useState<Pasted[]>([]);
  // What a screen reader is told of what others see happen in the list.
  const [said, setSaid] = useState({ text: "", n: 0 });
  const say = (now: string) => setSaid(({ n }) => ({ text: now, n: n + 1 }));
  const lines = linesOf(text);
  const taken = list?.map((x) => x.name) ?? [];

  const replace = (x: IndexerView) =>
    setList((l) => (l?.some((y) => y.name === x.name) ? l.map((y) => (y.name === x.name ? x : y)) : [...(l ?? []), x]));
  const drop = (line: string) => setPasted((ps) => ps.filter((p) => p.line !== line));
  const refuse = (p: Refused) => {
    // Not over one that is being asked again with another key.
    setPasted((ps) => ps.map((q) => (q.line === p.line && q.key === p.key ? p : q)));
    // The field with the key says so itself.
    if (p.key === undefined || !asksKey(p)) say(`${p.line}: ${briefly(p.check)}`);
  };
  // One request a line: each shows its answer when it has it, however slow the others are.
  const ask = ({ line, key }: Pasted) =>
    indexers.import([addressOf({ line, key })]).match(
      ([r]) => {
        if (!r?.indexer) return refuse({ line, key, check: r?.check ?? { name: line, ok: false }, spec: r?.spec });
        // No new line appears for one that is here, so that takes words.
        if (taken.includes(r.indexer.name)) toast.success(msg.ix_already({ name: r.indexer.name }));
        replace(r.indexer);
        drop(line);
        say(msg.ix_added({ name: r.indexer.name }));
      },
      (f) => refuse({ line, key, check: { name: line, ok: false, detail: f.message } }),
    );
  const add = (wanted: Pasted[]) => {
    setPasted((ps) => [
      ...ps.map((p) => wanted.find((w) => w.line === p.line) ?? p),
      ...wanted.filter((w) => !ps.some((p) => p.line === w.line)),
    ]);
    wanted.forEach((p) => void ask(p));
  };
  // Asked once for all that came from one Jackett or Prowlarr.
  const keyless = pasted.filter(asksKey);
  const sameHost = (line: string) => keyless.filter((p) => hostOf(p.line) === hostOf(line));
  const copy = async () => {
    const exported = indexers.export().map(({ lines: all }) => all.join("\n"));
    return (await copied(exported)) ? toast.success(msg.ix_copied()) : toast.error(msg.ix_copy_failed());
  };

  const opened = open && list?.find((x) => x.name === open.name);
  return (
    <div id={PAGE_ID} tabIndex={-1} className="space-y-6 outline-none">
      <div className="space-y-3">
        <textarea
          aria-label={msg.ix_paste()}
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          autoCapitalize="off"
          rows={Math.min(10, Math.max(4, lines.length + 1))}
          placeholder={msg.ix_paste_what()}
          className="block w-full resize-y rounded-md border bg-input/30 px-3 py-2 text-body pointer-coarse:text-field text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
        />
        <div className="flex justify-end">
          <Button
            size="sm"
            icon={<Plus />}
            disabled={!lines.length}
            onClick={() => {
              add(lines.map((line) => ({ line })));
              setText("");
            }}
          >
            {msg.add()}
          </Button>
        </div>
        {pasted.length > 0 && (
          <List aria-label={msg.ix_pasted()} className="[&>:has(+[data-key])]:border-b-0">
            {pasted.flatMap(({ check, ...p }) => [
              <Line
                key={p.line}
                state={check?.code === "indexer_needs_key" ? "warn" : stateOf(check)}
                wrong={check && briefly(check)}
                onOpen={check && (() => setRefused({ ...p, check }))}
              >
                {p.line.replace(/^https?:\/\//, "")}
              </Line>,
              ...(sameHost(p.line).at(-1)?.line === p.line
                ? [
                    <li key={`key ${hostOf(p.line)}`} data-key>
                      <KeyField
                        lines={sameHost(p.line)}
                        onKey={(key) => add(sameHost(p.line).map(({ line }) => ({ line, key })))}
                      />
                    </li>,
                  ]
                : []),
            ])}
          </List>
        )}
        <p role="status" className="sr-only">
          {/* A new node each time, so that the same words twice are said twice. */}
          <span key={said.n}>{said.text}</span>
        </p>
      </div>
      {!list ? (
        <Skeleton className="h-24" />
      ) : (
        list.length > 0 && (
          <div className="space-y-1">
            <div className="flex h-8 items-center justify-between pl-3 text-meta text-muted-foreground">
              <span id="ix-list">{msg.n_indexers({ count: list.length })}</span>
              <IconButton size="sm" tooltip label={msg.ix_copy()} onClick={() => void copy()}>
                <Copy />
              </IconButton>
            </div>
            <List aria-labelledby="ix-list">
              {list.map((x) => (
                <Row
                  key={x.name}
                  x={x}
                  // Not for one edited since: a slow check would be about what it was.
                  onChange={(now) => setList((l) => l?.map((y) => (y.spec === x.spec ? { ...y, ...now } : y)))}
                  onOpen={() => setOpen(x)}
                />
              ))}
            </List>
          </div>
        )
      )}
      {refused && (
        <RefusedEditor
          line={refused.line}
          check={refused.check}
          onClose={() => setRefused(undefined)}
          onRetry={(line) => {
            drop(refused.line);
            add([{ line, key: refused.key }]);
          }}
          onByHand={(line) =>
            setByHand({
              line: refused.line,
              draft: draftFrom(addressOf({ line, key: refused.key }), line === refused.line ? refused.spec : undefined),
            })
          }
          onRemoved={() => drop(refused.line)}
        />
      )}
      {byHand && (
        <IndexerEditor
          initial={byHand.draft}
          isNew
          taken={taken}
          onClose={() => setByHand(undefined)}
          onSaved={(x) => {
            replace(x);
            drop(byHand.line);
            say(msg.ix_added({ name: x.name }));
          }}
        />
      )}
      {open && (
        <IndexerEditor
          initial={draftOf(open)}
          known={opened?.enabled ? opened.check : (opened?.check ?? "none")}
          locked={open.source === "config"}
          taken={taken}
          onClose={() => setOpen(undefined)}
          onSaved={replace}
          onChecked={(check) => setList((l) => l?.map((y) => (y.spec === open.spec ? { ...y, check } : y)))}
          onRemoved={() => setList((l) => l?.filter((y) => y.name !== open.name))}
        />
      )}
    </div>
  );
};
