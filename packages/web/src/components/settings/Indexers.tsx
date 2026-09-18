import { CheckCircle2, CircleAlert, FlaskConical, Loader2, Lock, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, type Check, type IndexerSpec, type IndexerView } from "@/api";
import { Tip } from "@/components/Shortcuts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Empty, Field, Row, selectClass, Switch } from "./Settings";

// The form's shape: strings throughout, turned into a spec on save. Empty
// optional fields are dropped so the daemon sees the same thing config.toml
// would give it.
type Draft = {
  name: string;
  kind: "custom" | "torznab";
  url: string;
  format: "json" | "rss";
  movie: boolean;
  show: boolean;
  catMovie: string;
  catShow: string;
  items: string;
  title: string;
  hash: string;
  magnet: string;
  link: string;
  size: string;
  seeders: string;
  apiKey: string;
};
const BLANK: Draft = {
  name: "",
  kind: "custom",
  url: "",
  format: "json",
  movie: true,
  show: true,
  catMovie: "",
  catShow: "",
  items: "",
  title: "",
  hash: "",
  magnet: "",
  link: "",
  size: "",
  seeders: "",
  apiKey: "",
};
const draftOf = (x: IndexerView): Draft =>
  x.spec.kind === "torznab"
    ? { ...BLANK, name: x.name, kind: "torznab", url: x.spec.url, apiKey: x.spec.api_key }
    : {
        ...BLANK,
        name: x.name,
        url: x.spec.url,
        format: x.spec.format,
        movie: x.spec.kinds.includes("movie"),
        show: x.spec.kinds.includes("show"),
        catMovie: x.spec.cat?.movie ?? "",
        catShow: x.spec.cat?.show ?? "",
        items: x.spec.items ?? "",
        title: x.spec.title ?? "",
        hash: x.spec.hash ?? "",
        magnet: x.spec.magnet ?? "",
        link: x.spec.link ?? "",
        size: x.spec.size ?? "",
        seeders: x.spec.seeders ?? "",
      };
const opt = (s: string) => (s.trim() ? s.trim() : undefined);
const specOf = (d: Draft): IndexerSpec =>
  d.kind === "torznab"
    ? { kind: "torznab", url: d.url.trim(), api_key: d.apiKey.trim() }
    : {
        kind: "custom",
        url: d.url.trim(),
        format: d.format,
        kinds: [...(d.movie ? (["movie"] as const) : []), ...(d.show ? (["show"] as const) : [])],
        cat: opt(d.catMovie) || opt(d.catShow) ? { movie: opt(d.catMovie), show: opt(d.catShow) } : undefined,
        trackers: [],
        items: opt(d.items),
        title: opt(d.title),
        hash: opt(d.hash),
        magnet: opt(d.magnet),
        link: opt(d.link),
        size: opt(d.size),
        seeders: opt(d.seeders),
      };
// What the daemon would refuse, said before the round trip.
const problem = (d: Draft): string | undefined => {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(d.name)) return "Name: letters, digits, - and _ only";
  if (!/^https?:\/\//.test(d.url)) return "URL must start with http:// or https://";
  if (d.kind === "torznab") return d.apiKey.trim() ? undefined : "Torznab needs an API key";
  if (!d.url.includes("{query}")) return "URL needs {query} where the search term goes";
  if (!d.movie && !d.show) return "Pick at least one of movies, shows";
  if (!opt(d.hash) && !opt(d.magnet) && !opt(d.link) && d.format === "json")
    return "JSON needs one of hash, magnet or link to know what to download";
  return undefined;
};

const CheckMark = ({ check }: { check?: Check }) =>
  !check ? null : check.ok === true ? (
    <span className="flex items-center gap-1 text-xs text-success">
      <CheckCircle2 aria-hidden className="size-3.5" /> {check.detail}
    </span>
  ) : (
    <span className="flex items-center gap-1 text-xs text-destructive">
      <CircleAlert aria-hidden className="size-3.5" /> {check.detail}
    </span>
  );

const Editor = ({
  initial,
  onClose,
  onSaved,
}: {
  initial: Draft & { isNew: boolean };
  onClose: () => void;
  onSaved: (x: IndexerView) => void;
}) => {
  const [d, setD] = useState<Draft>(initial);
  const [busy, setBusy] = useState<"test" | "save">();
  const [check, setCheck] = useState<Check>();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => (setD((x) => ({ ...x, [k]: v })), setCheck(undefined));
  const setText = (k: keyof Draft, v: string) => (setD((x) => ({ ...x, [k]: v })), setCheck(undefined));
  const bad = problem(d);
  const test = async () => {
    setBusy("test");
    const r = await api.indexers.test(d.name, specOf(d));
    setBusy(undefined);
    if (r.ok) setCheck(r.data);
    else toast.error(r.error.message);
  };
  const save = async () => {
    setBusy("save");
    const r = await api.indexers.save(d.name, specOf(d));
    setBusy(undefined);
    if (!r.ok) return toast.error(r.error.message);
    onSaved(r.data);
    onClose();
  };
  const text = (k: keyof Draft, label: string, hint: string, placeholder?: string) => (
    <Field label={label} hint={hint} htmlFor={`ix-${k}`}>
      <Input
        id={`ix-${k}`}
        value={String(d[k])}
        placeholder={placeholder}
        onChange={(e) => setText(k, e.target.value)}
        className="font-mono text-xs"
      />
    </Field>
  );
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{initial.isNew ? "Add indexer" : `Edit ${initial.name}`}</SheetTitle>
          <SheetDescription>
            Any site with a search API that returns JSON or RSS, or a Torznab endpoint (Jackett, Prowlarr). Same fields
            as <code>[indexers.custom.*]</code> in config.toml.
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-4 px-4 pb-6">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Name" htmlFor="ix-name">
              <Input
                id="ix-name"
                value={d.name}
                disabled={!initial.isNew}
                placeholder="halden"
                onChange={(e) => set("name", e.target.value)}
              />
            </Field>
            <Field label="Kind" htmlFor="ix-kind">
              <select
                id="ix-kind"
                value={d.kind}
                onChange={(e) => set("kind", e.target.value === "torznab" ? "torznab" : "custom")}
                className={selectClass}
              >
                <option value="custom">JSON / RSS site</option>
                <option value="torznab">Torznab</option>
              </select>
            </Field>
          </div>
          {d.kind === "torznab" ? (
            <>
              {text(
                "url",
                "URL",
                "The indexer's Torznab endpoint.",
                "http://127.0.0.1:9117/api/v2.0/indexers/all/results/torznab",
              )}
              {text("apiKey", "API key", "From Jackett or Prowlarr.")}
            </>
          ) : (
            <>
              {text(
                "url",
                "Search URL",
                "{query} is replaced by the search term, {cat} by the category for the kind.",
                "https://halden.example/search?q={query}&cat={cat}",
              )}
              <div className="grid grid-cols-2 gap-3">
                <Field label="Format" htmlFor="ix-format">
                  <select
                    id="ix-format"
                    value={d.format}
                    onChange={(e) => set("format", e.target.value === "rss" ? "rss" : "json")}
                    className={selectClass}
                  >
                    <option value="json">JSON</option>
                    <option value="rss">RSS</option>
                  </select>
                </Field>
                <Field label="Searched for">
                  <div className="flex h-9 items-center gap-4 text-sm">
                    <label className="flex items-center gap-1.5">
                      <input type="checkbox" checked={d.movie} onChange={(e) => set("movie", e.target.checked)} />
                      Movies
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input type="checkbox" checked={d.show} onChange={(e) => set("show", e.target.checked)} />
                      Shows
                    </label>
                  </div>
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {text("catMovie", "Category: movies", "Fills {cat} for movie searches.", "207")}
                {text("catShow", "Category: shows", "Fills {cat} for show searches.", "208")}
              </div>
              <fieldset className="space-y-3 rounded-lg border p-3">
                <legend className="px-1 text-xs text-muted-foreground">
                  Fields — {d.format === "json" ? "dot paths into each item" : "element names in each <item>"}
                </legend>
                {d.format === "json" &&
                  text(
                    "items",
                    "Items",
                    "Path to the result array; leave empty when the body is the array.",
                    "results",
                  )}
                {text("title", "Title", d.format === "json" ? "Default: title" : "Default: <title>", "name")}
                <div className="grid grid-cols-2 gap-3">
                  {text("hash", "Info hash", "At least one of hash, magnet, link.", "info_hash")}
                  {text("magnet", "Magnet", d.format === "rss" ? "Default: <link> when it is a magnet" : "", "magnet")}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {text("link", ".torrent URL", d.format === "rss" ? "Default: <enclosure>" : "", "download")}
                  {text(
                    "size",
                    "Size",
                    d.format === "rss" ? "Default: <size> or enclosure length" : "Bytes or '1.5 GiB'",
                    "size",
                  )}
                </div>
                {text("seeders", "Seeders", d.format === "rss" ? "Default: torznab seeders attribute" : "", "seeders")}
              </fieldset>
            </>
          )}
          <div className="flex items-center justify-between gap-3 pt-2">
            <div className="min-w-0 text-xs">
              {bad ? <span className="text-muted-foreground">{bad}</span> : <CheckMark check={check} />}
            </div>
            <div className="flex shrink-0 gap-2">
              <Button variant="outline" size="sm" disabled={!!bad || busy !== undefined} onClick={() => void test()}>
                {busy === "test" ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />}
                Test
              </Button>
              <Button size="sm" disabled={!!bad || busy !== undefined} onClick={() => void save()}>
                {busy === "save" && <Loader2 className="size-4 animate-spin" />}
                Save
              </Button>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
};

export const IndexersTab = () => {
  const [list, setList] = useState<IndexerView[]>();
  const [editing, setEditing] = useState<Draft & { isNew: boolean }>();
  const [busy, setBusy] = useState<string>();
  const load = () => void api.indexers.list().then((r) => (r.ok ? setList(r.data) : toast.error(r.error.message)));
  useEffect(load, []);
  const replace = (x: IndexerView) =>
    setList((l) => (l?.some((y) => y.name === x.name) ? l.map((y) => (y.name === x.name ? x : y)) : [...(l ?? []), x]));
  const act = async (name: string, run: () => Promise<{ ok: boolean; error?: { message: string } }>) => {
    setBusy(name);
    const r = await run();
    setBusy(undefined);
    if (!r.ok && r.error) toast.error(r.error.message);
  };
  const toggle = (x: IndexerView) =>
    act(x.name, async () => {
      const r = await api.indexers.update(x.name, { enabled: !x.enabled });
      if (r.ok) replace(r.data);
      return r;
    });
  const test = (x: IndexerView) =>
    act(x.name, async () => {
      const r = await api.indexers.test(x.name);
      if (r.ok) replace({ ...x, check: r.data });
      return r;
    });
  const remove = (x: IndexerView) => {
    if (!confirm(`Remove indexer ${x.name}?`)) return;
    void act(x.name, async () => {
      const r = await api.indexers.remove(x.name);
      if (r.ok) setList((l) => l?.filter((y) => y.name !== x.name));
      return r;
    });
  };
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Searches run against every enabled indexer.</p>
        <Button size="sm" onClick={() => setEditing({ ...BLANK, isNew: true })}>
          <Plus className="size-4" /> Add
        </Button>
      </div>
      {!list ? (
        <div className="shimmer h-24 rounded-lg" />
      ) : list.length === 0 ? (
        <Empty>
          No indexers yet, so searches find nothing. Add one here, or an <code>[indexers.custom.*]</code> table in
          config.toml.
        </Empty>
      ) : (
        <ul className="divide-y rounded-lg border">
          {list.map((x) => (
            <Row
              key={x.name}
              title={
                <span className="flex items-center gap-2">
                  <span className={x.enabled ? "" : "text-muted-foreground line-through"}>{x.name}</span>
                  <Badge variant="outline" className="h-5 px-1.5 text-[10px]">
                    {x.spec.kind === "torznab" ? "torznab" : x.spec.format}
                  </Badge>
                </span>
              }
              sub={x.check ? <CheckMark check={x.check} /> : <span className="font-mono">{x.spec.url}</span>}
            >
              <Button
                size="icon"
                variant="ghost"
                className="size-8"
                aria-label={`Test ${x.name}`}
                disabled={busy !== undefined}
                onClick={() => void test(x)}
              >
                {busy === x.name ? <Loader2 className="size-4 animate-spin" /> : <FlaskConical className="size-4" />}
              </Button>
              {x.source === "config" ? (
                <Tip label="Set in config.toml; edit it there">
                  <span className="flex size-8 items-center justify-center text-muted-foreground" tabIndex={0}>
                    <Lock aria-label={`${x.name} is set in config.toml`} className="size-4" />
                  </span>
                </Tip>
              ) : (
                <>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8"
                    aria-label={`Edit ${x.name}`}
                    onClick={() => setEditing({ ...draftOf(x), isNew: false })}
                  >
                    <Pencil className="size-4" />
                  </Button>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8 text-muted-foreground hover:text-destructive"
                    aria-label={`Remove ${x.name}`}
                    disabled={busy !== undefined}
                    onClick={() => remove(x)}
                  >
                    <Trash2 className="size-4" />
                  </Button>
                  <Switch
                    checked={x.enabled}
                    disabled={busy !== undefined}
                    label={`${x.name} enabled`}
                    onChange={() => void toggle(x)}
                  />
                </>
              )}
            </Row>
          ))}
        </ul>
      )}
      {editing && <Editor initial={editing} onClose={() => setEditing(undefined)} onSaved={replace} />}
    </div>
  );
};
