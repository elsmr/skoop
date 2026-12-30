// API keys in an indexer's settings: what leaves the daemon has them taken out, and what comes back
// gets them put in again from what is saved. Free of valibot, as the web app uses it too.
import type { IndexerSpec } from "./settings";

// Stands where a key was in an address.
export const HIDDEN = "***";

const NAMED = /key|pass|token|auth|secret/i;
// Letters and digits mixed at length: a passkey, whatever it is called or in the path under no name.
const TOKEN = /^(?=.*\d)(?=.*[a-z])[a-z0-9]{16,}$/i;
const SLOT = /^\{(query|cat)\}$/;

// An address in the parts that may each be a key, with what they are called.
type Part = { at: string; before: string; value: string; secret: boolean };
const partsOf = (url: string): Part[] => {
  const [, scheme = "", login = "", address = ""] = /^([a-z]+:\/\/)?([^/?#@]*@)?(.*)$/is.exec(url) ?? [];
  const [path = "", ...rest] = address.split("?");
  const query = rest.length ? rest.join("?").split("&") : [];
  return [
    { at: "scheme", before: "", value: scheme, secret: false },
    ...(login ? [{ at: "login", before: "", value: login.slice(0, -1), secret: true }] : []),
    ...path.split("/").map((value, i) => ({
      at: `path ${i}`,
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

// A private tracker's address has the passkey in it, and a magnet names its trackers.
export const hideMagnetKeys = (magnet: string): string =>
  magnet.replace(/([?&]tr=)([^&]*)/gi, (all: string, name: string, tracker: string) => {
    const address = tracker.replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
    const hidden = hideKeys(address);
    return hidden === address ? all : name + encodeURIComponent(hidden);
  });

const fillKeys = (url: string, saved: string): string => {
  const known = new Map(partsOf(saved).map((p) => [p.at, p.value]));
  return joined(partsOf(url).map((p) => (p.value === HIDDEN ? { ...p, value: known.get(p.at) ?? HIDDEN } : p)));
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
  return { ...spec, url, trackers: spec.trackers.map((t) => trackers.find((s) => hideKeys(s) === t) ?? t) };
};

export const isHidden = (spec: IndexerSpec): boolean =>
  [spec.url, ...(spec.kind === "custom" ? spec.trackers : [])].some((x) => partsOf(x).some((p) => p.value === HIDDEN));
