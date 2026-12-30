import { Copy, Pencil, Plus, RefreshCw } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import {
  Badge,
  Button,
  EmptyState,
  IconButton,
  List,
  ListRow,
  Locked,
  Skeleton,
  Spinner,
  Switch,
  toast,
} from "@skoop/ui";
import type { RA } from "@skoop/std/result";
import { useFetched, useTask } from "@/shared/hooks";
import { m as msg } from "@/paraglide/messages";
import { CheckMark, type Draft, draftFrom, draftOf, IndexerEditor } from "./IndexerEditor";
import type { Check, IndexerSpec, IndexerView } from "@skoop/contract";
import { indexers } from "@/api/settings";

const FORMAT = { json: "JSON", rss: "RSS" } as const;
const formatOf = (spec: IndexerSpec) => (spec.kind === "torznab" ? "Torznab" : FORMAT[spec.format]);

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

const Row = ({
  x,
  onChange,
  onEdit,
}: {
  x: IndexerView;
  onChange: (now: Partial<IndexerView>) => void;
  onEdit: () => void;
}) => {
  const [busy, run] = useTask();
  const [checking, check] = useTask();
  const test = () =>
    void check(
      () => indexers.test(x.name),
      (result) => onChange({ check: result }),
    );
  // The daemon forgets its checks when it restarts.
  const onMount = useEffectEvent(() => x.enabled && !x.check && test());
  useEffect(() => void onMount(), []);
  return (
    <ListRow
      title={
        <span className="flex items-center gap-2">
          <span className={x.enabled ? "" : "text-muted-foreground"}>{x.name}</span>
          <Badge variant="tag">{formatOf(x.spec)}</Badge>
        </span>
      }
      sub={!x.enabled ? msg.ix_off() : checking ? msg.ix_checking() : x.check && <CheckMark check={x.check} />}
    >
      {x.enabled && x.check?.ok !== true && (
        <IconButton size="sm" label={msg.ix_check_again({ name: x.name })} loading={checking} onClick={test}>
          <RefreshCw />
        </IconButton>
      )}
      {x.source === "config" ? (
        <Locked tip={msg.set_in_config_toml()} label={msg.name_set_in_config_toml({ name: x.name })} size="sm" />
      ) : (
        <>
          <IconButton size="sm" label={msg.edit_name({ name: x.name })} onClick={onEdit}>
            <Pencil className="size-4" />
          </IconButton>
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
        </>
      )}
    </ListRow>
  );
};

// A pasted line on its way: being asked while it has no `check`, else refused for the reason in it.
type Pasted = { line: string; check?: Check; spec?: IndexerSpec };

// `onList`: for a page around this one that goes by what is there, told when it loads or changes.
export const IndexersTab = ({ onList }: { onList?: (list: IndexerView[]) => void }) => {
  const [list, setList] = useFetched(() => indexers.list());
  const onChanged = useEffectEvent((now: IndexerView[]) => onList?.(now));
  useEffect(() => {
    if (list) onChanged(list);
  }, [list]);
  const [editing, setEditing] = useState<{ draft: Draft & { isNew: boolean }; line?: string }>();
  const [text, setText] = useState("");
  const [pasted, setPasted] = useState<Pasted[]>([]);
  const [added, setAdded] = useState<string[]>([]);
  const checking = pasted.some((p) => !p.check);
  const lines = linesOf(text);

  const replace = (x: IndexerView) =>
    setList((l) => (l?.some((y) => y.name === x.name) ? l.map((y) => (y.name === x.name ? x : y)) : [...(l ?? []), x]));
  const drop = (line: string) => setPasted((ps) => ps.filter((p) => p.line !== line));
  // Refused lines go back in the box, to be put right there.
  const refuse = (p: Pasted) => {
    setPasted((ps) => ps.map((q) => (q.line === p.line ? p : q)));
    setText((t) => linesOf(`${t}\n${p.line}`).join("\n"));
  };
  // One request a line: each shows its answer when it has it, however slow the others are.
  const ask = (line: string) =>
    indexers.import([line]).match(
      ([r]) => {
        if (!r?.indexer) return refuse({ line, check: r?.check ?? { name: line, ok: false }, spec: r?.spec });
        const { indexer } = r;
        replace(indexer);
        drop(line);
        setAdded((names) => [...new Set([...names, indexer.name])]);
      },
      (f) => refuse({ line, check: { name: line, ok: false, detail: f.message } }),
    );
  const add = () => {
    setText("");
    setAdded([]);
    setPasted(lines.map((line) => ({ line })));
    lines.forEach((line) => void ask(line));
  };
  const copy = async () => {
    const exported = indexers.export().map(({ lines: all }) => all.join("\n"));
    return (await copied(exported)) ? toast.success(msg.ix_copied()) : toast.error(msg.ix_copy_failed());
  };

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <p className="text-body text-muted-foreground">{msg.ix_intro()}</p>
        <label htmlFor="ix-paste" className="block text-body">
          {msg.ix_paste()}
        </label>
        <textarea
          id="ix-paste"
          aria-describedby="ix-paste-hint"
          value={text}
          onChange={(e) => setText(e.target.value)}
          spellCheck={false}
          autoCapitalize="off"
          rows={Math.min(10, Math.max(3, lines.length + 1))}
          placeholder={"https://site.example/api/search?q=test\nhttps://other.example/torznab/api?apikey=…"}
          className="w-full resize-y rounded-md border bg-input/30 px-3 py-2 font-mono text-meta leading-5 pointer-coarse:text-field text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <div className="flex items-start justify-between gap-4">
          <p id="ix-paste-hint" className="text-2xs text-muted-foreground">
            {msg.ix_paste_hint()}
          </p>
          <Button size="sm" icon={<Plus />} disabled={!lines.length} loading={checking} onClick={add}>
            {msg.add()}
          </Button>
        </div>
        <div role="status" className="space-y-3">
          {added.length > 0 && <p className="text-meta text-success">{msg.ix_added({ names: added.join(", ") })}</p>}
          {pasted.length > 0 && (
            <List>
              {pasted.map((p) => (
                <ListRow
                  key={p.line}
                  icon={!p.check && <Spinner className="size-4 text-muted-foreground" />}
                  title={<span className="font-mono text-meta">{p.line}</span>}
                  sub={p.check ? <CheckMark check={p.check} /> : msg.ix_checking()}
                >
                  {p.check && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setEditing({
                          line: p.line,
                          draft: { ...draftFrom(p.line, p.spec), isNew: true },
                        })
                      }
                    >
                      {msg.ix_by_hand()}
                    </Button>
                  )}
                </ListRow>
              ))}
            </List>
          )}
        </div>
      </div>
      {!list ? (
        <Skeleton className="h-24" />
      ) : list.length === 0 ? (
        <EmptyState size="sm">{msg.ix_empty()}</EmptyState>
      ) : (
        <div className="space-y-3">
          <List>
            {list.map((x) => (
              <Row
                key={x.name}
                x={x}
                // Not for one edited since: a slow check would be about what it was.
                onChange={(now) => setList((l) => l?.map((y) => (y.spec === x.spec ? { ...y, ...now } : y)))}
                onEdit={() => setEditing({ draft: { ...draftOf(x), isNew: false } })}
              />
            ))}
          </List>
          <div className="flex items-center justify-between gap-4">
            <p className="text-2xs text-muted-foreground">{msg.ix_copy_hint()}</p>
            <Button size="sm" variant="outline" icon={<Copy />} onClick={() => void copy()}>
              {msg.ix_copy()}
            </Button>
          </div>
        </div>
      )}
      {editing && (
        <IndexerEditor
          initial={editing.draft}
          taken={list?.map((x) => x.name) ?? []}
          onClose={() => setEditing(undefined)}
          onSaved={(x) => {
            replace(x);
            const { line } = editing;
            if (line === undefined) return;
            drop(line);
            setText((t) =>
              linesOf(t)
                .filter((l) => l !== line)
                .join("\n"),
            );
          }}
          onRemoved={(name) => setList((l) => l?.filter((y) => y.name !== name))}
        />
      )}
    </div>
  );
};
