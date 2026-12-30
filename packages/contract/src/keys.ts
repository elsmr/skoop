// API keys in an indexer's settings: what leaves the daemon has them taken out, and what comes back
// gets them put in again from what is saved. Free of valibot, as the web app uses it too.
import type { IndexerSpec } from "./settings";

// Stands where a key was in an address.
export const HIDDEN = "***";

const NAMED = /key|pass|token|auth|secret|^(pk|pid|sid|sig)$/i;
// A passkey, whatever it is called or in the path under no name: letters and digits mixed at
// length, or just very long. A slug that looks like one is hidden too, which costs nothing.
const TOKEN = /^(?=.*\d)(?=.*[a-z])[a-z0-9._~-]{16,}$|^[a-z0-9]{32,}$/i;
const SLOT = /^\{(query|cat)\}$/;

// An address in the parts that may each be a key. `at` says which: a path has only places.
type Part = { at: string; before: string; value: string; secret: boolean };
const partsOf = (url: string): Part[] => {
  const [, scheme = "", login = "", address = ""] = /^([a-z]+:\/\/)?([^/?#@]*@)?(.*)$/is.exec(url) ?? [];
  const [path = "", ...rest] = address.split("?");
  const query = rest.length ? rest.join("?").split("&") : [];
  return [
    { at: "scheme", before: "", value: scheme, secret: false },
    ...(login ? [{ at: "login", before: "", value: login.slice(0, -1), secret: true }] : []),
    ...path.split("/").map((value, i) => ({
      at: "path",
      before: i ? "/" : login ? "@" : "",
      value,
      secret: i > 0 && TOKEN.test(value),
    })),
    ...query.map((pair, i) => {
      const [name = "", ...value] = pair.split("=");
      const text = value.join("=");
      return {
        at: `query ${name.toLowerCase()}`,
        before: `${i ? "&" : "?"}${name}${pair.includes("=") ? "=" : ""}`,
        value: text,
        secret:
          text !== "" && !SLOT.test(text) && ((NAMED.test(name) && !/^keywords?$/i.test(name)) || TOKEN.test(text)),
      };
    }),
  ];
};
const joined = (parts: Part[]) => parts.map((p) => p.before + p.value).join("");

export const keysIn = (url: string): string[] => partsOf(url).flatMap((p) => (p.secret ? [p.value] : []));

export const hideKeys = (url: string): string =>
  joined(partsOf(url).map((p) => (p.secret ? { ...p, value: HIDDEN } : p)));

// A private tracker's address has the passkey in it, and a magnet names its trackers and other sources.
export const hideMagnetKeys = (magnet: string): string =>
  magnet.replace(/([?&](?:tr|xs|as|ws)(?:\.\d+)?=)([^&]*)/gi, (all: string, name: string, source: string) => {
    const address = source.replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
    const hidden = hideKeys(address);
    return hidden === address ? all : name + encodeURIComponent(hidden);
  });

const secretOrHidden = (p: Part) => p.secret || p.value === HIDDEN;
// The nth hidden part of a kind is the nth key of that kind in `saved`. When one side has more of
// them than the other, which is which is a guess, and a key in the wrong place is worse than none.
const fillKeys = (url: string, saved: string): string => {
  const known = Map.groupBy(
    partsOf(saved).filter((p) => p.secret),
    (p) => p.at,
  );
  const parts = partsOf(url);
  const asked = Map.groupBy(parts.filter(secretOrHidden), (p) => p.at);
  return joined(
    parts.map((p) => {
      const [there = [], here = []] = [known.get(p.at), asked.get(p.at)];
      const value = p.value === HIDDEN && there.length === here.length ? there[here.indexOf(p)]?.value : undefined;
      return value === undefined ? p : { ...p, value };
    }),
  );
};

export const hideSpec = (spec: IndexerSpec): IndexerSpec =>
  spec.kind === "torznab"
    ? { ...spec, url: hideKeys(spec.url), api_key: "" }
    : { ...spec, url: hideKeys(spec.url), trackers: spec.trackers.map(hideKeys) };

// `spec` with every key left empty or hidden taken from `saved`.
export const fillSpec = (spec: IndexerSpec, saved: IndexerSpec): IndexerSpec => {
  const url = fillKeys(spec.url, saved.url);
  if (spec.kind === "torznab")
    return { ...spec, url, api_key: spec.api_key || (saved.kind === "torznab" ? saved.api_key : "") };
  const trackers = saved.kind === "custom" ? saved.trackers : [];
  // Two of one site look alike once hidden, so the nth is the nth.
  const nth = (t: string, i: number) => spec.trackers.slice(0, i).filter((x) => x === t).length;
  return {
    ...spec,
    url,
    trackers: spec.trackers.map((t, i) => trackers.filter((s) => hideKeys(s) === t)[nth(t, i)] ?? t),
  };
};

export const isHidden = (spec: IndexerSpec): boolean =>
  [spec.url, ...(spec.kind === "custom" ? spec.trackers : [])].some((x) => partsOf(x).some((p) => p.value === HIDDEN));
