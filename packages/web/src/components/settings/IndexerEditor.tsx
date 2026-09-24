import { FlaskConical } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useTasks } from "@/lib/hooks";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { StatusIcon } from "@/components/ui/status";
import { cn } from "@/lib/utils";
import { m as msg } from "@/paraglide/messages";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { Check, IndexerSpec, IndexerView } from "@skoop/contract";
import { indexers } from "@/api/settings";

// The form's shape: strings throughout, turned into a spec on save. Empty
// optional fields are dropped so the daemon sees the same thing config.toml
// would give it.
export type Draft = {
  name: string;
  kind: "custom" | "torznab";
  url: string;
  format: "json" | "rss";
  movie: boolean;
  series: boolean;
  catMovie: string;
  catSeries: string;
  items: string;
  title: string;
  hash: string;
  magnet: string;
  link: string;
  size: string;
  seeders: string;
  apiKey: string;
};
export const BLANK: Draft = {
  name: "",
  kind: "custom",
  url: "",
  format: "json",
  movie: true,
  series: true,
  catMovie: "",
  catSeries: "",
  items: "",
  title: "",
  hash: "",
  magnet: "",
  link: "",
  size: "",
  seeders: "",
  apiKey: "",
};
export const draftOf = (x: IndexerView): Draft =>
  x.spec.kind === "torznab"
    ? { ...BLANK, name: x.name, kind: "torznab", url: x.spec.url, apiKey: x.spec.api_key }
    : {
        ...BLANK,
        name: x.name,
        url: x.spec.url,
        format: x.spec.format,
        movie: x.spec.kinds.includes("movie"),
        series: x.spec.kinds.includes("series"),
        catMovie: x.spec.cat?.movie ?? "",
        catSeries: x.spec.cat?.series ?? "",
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
        kinds: [...(d.movie ? (["movie"] as const) : []), ...(d.series ? (["series"] as const) : [])],
        cat: opt(d.catMovie) || opt(d.catSeries) ? { movie: opt(d.catMovie), series: opt(d.catSeries) } : undefined,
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
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(d.name)) return msg.ix_bad_name();
  if (!/^https?:\/\//.test(d.url)) return msg.ix_bad_url();
  if (d.kind === "torznab") return d.apiKey.trim() ? undefined : msg.ix_needs_api_key();
  if (!d.url.includes("{query}")) return msg.ix_needs_query();
  if (!d.movie && !d.series) return msg.ix_needs_kind();
  if (!opt(d.hash) && !opt(d.magnet) && !opt(d.link) && d.format === "json") return msg.ix_needs_locator();
  return undefined;
};

export const CheckMark = ({ check }: { check?: Check }) =>
  check && (
    <span className={cn("flex items-center gap-1 text-xs", check.ok === true ? "text-success" : "text-destructive")}>
      <StatusIcon status={check.ok === true ? "ok" : "bad"} className="size-3.5 text-current" /> {check.detail}
    </span>
  );

export const IndexerEditor = ({
  initial,
  onClose,
  onSaved,
}: {
  initial: Draft & { isNew: boolean };
  onClose: () => void;
  onSaved: (x: IndexerView) => void;
}) => {
  const [d, setD] = useState<Draft>(initial);
  const [busy, run] = useTasks<"test" | "save">();
  const [check, setCheck] = useState<Check>();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => (setD((x) => ({ ...x, [k]: v })), setCheck(undefined));
  const setText = (k: keyof Draft, v: string) => (setD((x) => ({ ...x, [k]: v })), setCheck(undefined));
  const bad = problem(d);
  const test = () => run("test", () => indexers.test(d.name, specOf(d)), setCheck);
  const save = () =>
    run(
      "save",
      () => indexers.save(d.name, specOf(d)),
      (x) => {
        onSaved(x);
        onClose();
      },
    );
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
          <SheetTitle>{initial.isNew ? msg.add_indexer() : msg.edit_name({ name: initial.name })}</SheetTitle>
          <SheetDescription>
            {msg.ix_description()} {msg.same_fields_as()} <code>[indexers.custom.*]</code> {msg.in_config_toml()}
          </SheetDescription>
        </SheetHeader>
        <div className="space-y-4 px-4 pb-6">
          <div className="grid grid-cols-2 gap-3">
            <Field label={msg.name()} htmlFor="ix-name">
              <Input
                id="ix-name"
                value={d.name}
                disabled={!initial.isNew}
                // oxlint-disable-next-line skoop/no-jsx-literals -- an example, not prose
                placeholder="halden"
                onChange={(e) => set("name", e.target.value)}
              />
            </Field>
            <Field label={msg.kind()} htmlFor="ix-kind">
              <Select
                id="ix-kind"
                value={d.kind}
                onChange={(e) => set("kind", e.target.value === "torznab" ? "torznab" : "custom")}
              >
                <option value="custom">{msg.json_rss_site()}</option>
                <option value="torznab">Torznab</option>
              </Select>
            </Field>
          </div>
          {d.kind === "torznab" ? (
            <>
              {text(
                "url",
                msg.url(),
                msg.ix_torznab_url_hint(),
                "http://127.0.0.1:9117/api/v2.0/indexers/all/results/torznab",
              )}
              {text("apiKey", msg.api_key(), msg.ix_api_key_hint())}
            </>
          ) : (
            <>
              {text("url", msg.search_url(), msg.ix_search_url_hint(), "https://halden.example/search?q={query}&cat={cat}")}
              <div className="grid grid-cols-2 gap-3">
                <Field label={msg.format()} htmlFor="ix-format">
                  <Select
                    id="ix-format"
                    value={d.format}
                    onChange={(e) => set("format", e.target.value === "rss" ? "rss" : "json")}
                  >
                    <option value="json">JSON</option>
                    <option value="rss">RSS</option>
                  </Select>
                </Field>
                <Field label={msg.searched_for()}>
                  <div className="flex h-9 items-center gap-4 text-sm">
                    <label className="flex items-center gap-1.5">
                      <input type="checkbox" checked={d.movie} onChange={(e) => set("movie", e.target.checked)} />
                      {msg.movies()}
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input type="checkbox" checked={d.series} onChange={(e) => set("series", e.target.checked)} />
                      {msg.series()}
                    </label>
                  </div>
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                {text("catMovie", msg.category_movies(), msg.ix_cat_movies_hint(), "207")}
                {text("catSeries", msg.category_series(), msg.ix_cat_series_hint(), "208")}
              </div>
              <fieldset className="space-y-3 rounded-lg border p-3">
                <legend className="px-1 text-xs text-muted-foreground">
                  {d.format === "json" ? msg.ix_fields_json() : msg.ix_fields_rss()}
                </legend>
                {d.format === "json" && text("items", msg.items(), msg.ix_items_hint(), "results")}
                {text(
                  "title",
                  msg.title(),
                  msg.default_value({ value: d.format === "json" ? "title" : "<title>" }),
                  "name",
                )}
                <div className="grid grid-cols-2 gap-3">
                  {text("hash", msg.info_hash(), msg.ix_hash_hint(), "info_hash")}
                  {text("magnet", msg.magnet(), d.format === "rss" ? msg.ix_magnet_rss_hint() : "", "magnet")}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {text(
                    "link",
                    msg.torrent_url(),
                    d.format === "rss" ? msg.default_value({ value: "<enclosure>" }) : "",
                    "download",
                  )}
                  {text(
                    "size",
                    msg.size(),
                    d.format === "rss" ? msg.ix_size_rss_hint() : msg.ix_size_json_hint(),
                    "size",
                  )}
                </div>
                {text("seeders", msg.seeders(), d.format === "rss" ? msg.ix_seeders_rss_hint() : "", "seeders")}
              </fieldset>
            </>
          )}
          <div className="flex items-center justify-between gap-3 pt-2">
            <div className="min-w-0 text-xs">
              {bad ? <span className="text-muted-foreground">{bad}</span> : <CheckMark check={check} />}
            </div>
            <div className="flex shrink-0 gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={!!bad || busy !== undefined}
                loading={busy === "test"}
                icon={<FlaskConical />}
                onClick={() => void test()}
              >
                {msg.test()}
              </Button>
              <Button
                size="sm"
                disabled={!!bad || busy !== undefined}
                loading={busy === "save"}
                onClick={() => void save()}
              >
                {msg.save()}
              </Button>
            </div>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  );
};
