import { FlaskConical, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Disclosure,
  DisclosureContent,
  DisclosureTrigger,
  Field,
  Input,
  Select,
  StatusIcon,
  cn,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@skoop/ui";
import { useTasks } from "@/shared/hooks";
import { m as msg } from "@/paraglide/messages";
import type { Check, IndexerSpec, IndexerView } from "@skoop/contract";
import { fillSpec, HIDDEN } from "@skoop/contract/keys";
import { indexers } from "@/api/settings";

// The form's shape: strings throughout, turned into a spec on save. Empty
// optional fields are dropped so the daemon sees the same thing config.toml
// would give it. `trackers` has no field here and is only carried along.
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
  trackers: string[];
};
const BLANK: Draft = {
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
  trackers: [],
};
export const draftOf = (x: Pick<IndexerView, "name" | "spec">): Draft =>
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
        trackers: x.spec.trackers,
      };
// A pasted line that did not work: as much as the daemon could tell, which it sends without the API
// keys, so those come from the line; else its address, for the rest to be filled in.
export const draftFrom = (line: string, spec?: IndexerSpec): Draft => {
  const url = line.replace(/#.*$/, "").trim();
  if (spec) {
    const api_key = URL.canParse(url)
      ? [...new URL(url).searchParams].find(([k]) => k.toLowerCase() === "apikey")?.[1]
      : undefined;
    const trackers = new URLSearchParams(line.slice(line.indexOf("#") + 1)).getAll("tracker");
    const pasted: IndexerSpec =
      spec.kind === "torznab" ? { kind: "torznab", url, api_key: api_key ?? "" } : { ...spec, url, trackers };
    const draft = draftOf({ name: "", spec: fillSpec(spec, pasted) });
    // One it has from an indexer that is here already: its key is not in the line, and there is no field for it.
    return { ...draft, trackers: draft.trackers.filter((t) => !t.includes(HIDDEN)) };
  }
  return { ...BLANK, url, kind: /\/torznab(\/|$)/i.test(url) ? "torznab" : "custom" };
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
        trackers: d.trackers,
        items: opt(d.items),
        title: opt(d.title),
        hash: opt(d.hash),
        magnet: opt(d.magnet),
        link: opt(d.link),
        size: opt(d.size),
        seeders: opt(d.seeders),
      };
// What the daemon would refuse, said before the round trip.
const problem = (d: Draft, keySaved: boolean): string | undefined => {
  if (!/^[a-z0-9][a-z0-9_-]*$/i.test(d.name)) return msg.ix_bad_name();
  if (!/^https?:\/\//.test(d.url)) return msg.ix_bad_url();
  if (d.kind === "torznab") return d.apiKey.trim() || keySaved ? undefined : msg.ix_needs_api_key();
  if (!d.url.includes("{query}")) return msg.ix_needs_query();
  if (!d.movie && !d.series) return msg.ix_needs_kind();
  if (!opt(d.hash) && !opt(d.magnet) && !opt(d.link) && d.format === "json") return msg.ix_needs_locator();
  return undefined;
};

// What is wrong and what to do about it, by the daemon's code for it.
const ADVICE: Record<string, (p: Record<string, string>) => string> = {
  indexer_unreachable: (p) => msg.ix_unreachable({ host: p.host ?? "" }),
  indexer_refused: (p) => msg.ix_refused({ host: p.host ?? "" }),
  indexer_not_there: (p) => msg.ix_not_there({ host: p.host ?? "" }),
  indexer_http: (p) => msg.ix_http({ host: p.host ?? "", status: p.status ?? "" }),
  indexer_web_page: () => msg.ix_web_page(),
  indexer_said: (p) => msg.ix_said({ host: p.host ?? "", said: p.said ?? "" }),
  indexer_no_results: (p) => msg.ix_no_results({ word: p.word ?? "" }),
  indexer_no_sample: (p) => msg.ix_no_sample({ word: p.word ?? "" }),
  indexer_no_fields: () => msg.ix_no_fields(),
  indexer_not_understood: () => msg.ix_not_understood(),
  indexer_bad_url: () => msg.ix_bad_url(),
  indexer_no_query: () => msg.ix_no_query(),
  indexer_key_missing: () => msg.ix_key_missing({ hidden: HIDDEN }),
  indexer_needs_key: () => msg.ix_needs_key(),
  indexer_bad_option: (p) => msg.ix_bad_option({ key: p.key ?? "" }),
};
const said = ({ code, params, detail }: Check) =>
  (code === undefined ? undefined : ADVICE[code])?.(
    Object.fromEntries(Object.entries(params ?? {}).map(([k, x]) => [k, String(x)])),
  ) ?? detail;

export const CheckMark = ({ check }: { check: Check }) => (
  <span className="flex items-start gap-1.5 text-meta whitespace-normal">
    <StatusIcon
      status={check.ok === true ? "ok" : check.ok === "warn" ? "warn" : "bad"}
      label={check.ok === true ? msg.ix_works() : check.ok === "warn" ? msg.check_warning() : msg.state_failed()}
      className="mt-0.5 size-3.5"
    />
    <span className={cn("min-w-0 wrap-anywhere", check.ok === true ? "text-muted-foreground" : "text-foreground")}>
      {said(check)}
    </span>
  </span>
);

export const IndexerEditor = ({
  initial,
  taken,
  onClose,
  onSaved,
  onRemoved,
}: {
  initial: Draft & { isNew: boolean };
  taken: string[];
  onClose: () => void;
  onSaved: (x: IndexerView) => void;
  onRemoved: (name: string) => void;
}) => {
  const [d, setD] = useState<Draft>(initial);
  const [busy, run] = useTasks<"test" | "save" | "remove">();
  const [check, setCheck] = useState<Check>();
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => (setD((x) => ({ ...x, [k]: v })), setCheck(undefined));
  type TextKey = Exclude<keyof Draft, "kind" | "format" | "movie" | "series" | "trackers">;
  const setText = (k: TextKey, v: string) => (setD((x) => ({ ...x, [k]: v })), setCheck(undefined));
  const keySaved = !initial.isNew && initial.kind === "torznab";
  const bad = initial.isNew && taken.includes(d.name) ? msg.name_exists({ name: d.name }) : problem(d, keySaved);
  const test = () => run("test", () => indexers.test(d.name, specOf(d)), setCheck);
  const save = () =>
    run(
      "save",
      // An update leaves one that is turned off so.
      () => (initial.isNew ? indexers.save(d.name, specOf(d)) : indexers.update(d.name, { spec: specOf(d) })),
      (x) => {
        onSaved(x);
        onClose();
      },
    );
  const remove = () =>
    run(
      "remove",
      () => indexers.remove(d.name),
      () => {
        onRemoved(d.name);
        onClose();
      },
    );
  const text = (k: TextKey, label: string, hint: string, placeholder?: string) => (
    <Field label={label} hint={hint} htmlFor={`ix-${k}`}>
      <Input
        id={`ix-${k}`}
        value={d[k]}
        placeholder={placeholder}
        onChange={(e) => setText(k, e.target.value)}
        className="font-mono text-meta"
      />
    </Field>
  );
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent closeLabel={msg.close()} className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>{initial.isNew ? msg.add_indexer() : msg.edit_name({ name: initial.name })}</SheetTitle>
          <SheetDescription>{msg.ix_description()}</SheetDescription>
        </SheetHeader>
        <div className="space-y-4 px-4 pb-6">
          <Field label={msg.name()} htmlFor="ix-name">
            <Input
              id="ix-name"
              value={d.name}
              disabled={!initial.isNew}
              // oxlint-disable-next-line skoop/no-jsx-literals -- an example, not prose
              placeholder="example"
              onChange={(e) => set("name", e.target.value)}
            />
          </Field>
          {d.kind === "torznab" ? (
            <>
              {text(
                "url",
                msg.url(),
                msg.ix_torznab_url_hint(),
                "http://127.0.0.1:9117/api/v2.0/indexers/all/results/torznab",
              )}
              {text("apiKey", msg.api_key(), keySaved ? msg.ix_api_key_keep() : msg.ix_api_key_hint())}
            </>
          ) : (
            text(
              "url",
              msg.search_url(),
              d.url.includes(HIDDEN) ? msg.ix_url_keep({ hidden: HIDDEN }) : msg.ix_search_url_hint(),
              "https://json.example/search?q={query}&cat={cat}",
            )
          )}
          <Disclosure defaultOpen={initial.isNew}>
            <DisclosureTrigger>{msg.ix_advanced()}</DisclosureTrigger>
            <DisclosureContent className="space-y-4 pt-4">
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
              {d.kind === "custom" && (
                <>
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
                      <div className="flex h-9 items-center gap-4 text-body">
                        <Checkbox checked={d.movie} onCheckedChange={(on) => set("movie", on === true)}>
                          {msg.movies()}
                        </Checkbox>
                        <Checkbox checked={d.series} onCheckedChange={(on) => set("series", on === true)}>
                          {msg.series()}
                        </Checkbox>
                      </div>
                    </Field>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    {text("catMovie", msg.category_movies(), msg.ix_cat_movies_hint(), "movies")}
                    {text("catSeries", msg.category_series(), msg.ix_cat_series_hint(), "tv")}
                  </div>
                  <fieldset className="space-y-3 rounded-lg border p-3">
                    <legend className="px-1 text-2xs text-muted-foreground">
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
            </DisclosureContent>
          </Disclosure>
          <div className="flex items-center justify-between gap-3 pt-2">
            <div className="min-w-0 text-meta">
              {bad ? <span className="text-muted-foreground">{bad}</span> : check && <CheckMark check={check} />}
            </div>
            <div className="flex shrink-0 gap-2">
              {!initial.isNew && (
                <ConfirmDialog
                  icon={<Trash2 />}
                  title={msg.remove_indexer_q({ name: initial.name })}
                  cancel={msg.cancel()}
                  confirm={msg.remove()}
                  onConfirm={() => void remove()}
                >
                  <Button variant="ghost" size="sm" disabled={busy !== undefined} loading={busy === "remove"}>
                    {msg.remove()}
                  </Button>
                </ConfirmDialog>
              )}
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
