import { type Check, keysIn, type Release } from "@skoop/contract";
import { err, errAsync, type Failure, ok, type R, type RA } from "@skoop/std/result";
import { toCheck } from "../check";
import { getText, type HttpInit, statusOf } from "../http";

// A search nearly every video site has results for, so none is worth a warning.
export const PROBE = "1080p";

const hostOf = (url: string) => new URL(url).host;

const refusal = (scope: string, code: string, message: string, params: Failure["params"] = {}): Failure => ({
  scope,
  message,
  code,
  params,
});

const unreached = (url: string, f: Failure): Failure => {
  const status = statusOf(f);
  const code =
    status === undefined
      ? "indexer_unreachable"
      : status === 401 || status === 403
        ? "indexer_refused"
        : status === 404 || status === 410
          ? "indexer_not_there"
          : "indexer_http";
  // Bun names the whole address in some of its errors, and the API key is in there.
  const message = f.message.replaceAll(/https?:\/\/[^\s"']+/g, hostOf(url));
  return { ...f, message, cause: undefined, code, params: { host: hostOf(url), status: status ?? 0 } };
};

// A site that is down for a moment, asks for a sign-in or refuses a key often says so with a 200.
const readable =
  (scope: string, url: string) =>
  (text: string): R<string> => {
    const start = text.slice(0, 5000).replace(/<!--[\s\S]*?-->/g, "");
    if (/^\s*<(!doctype html|html)\b/i.test(start))
      return err(
        refusal(scope, "indexer_web_page", `${hostOf(url)} answered with a web page, not JSON or RSS`, {
          host: hostOf(url),
        }),
      );
    const words = /^\s*(?:<\?xml[^>]*>\s*)?<error\b[^>]*\bdescription="([^"]*)"/i.exec(text)?.[1];
    if (words === undefined) return ok(text);
    // Some repeat the key they refuse.
    const said = keysIn(url)
      .flatMap((key) => [key, new URLSearchParams(`k=${key}`).get("k") ?? key])
      .filter((key) => key.length > 3)
      .reduce((s, key) => s.replaceAll(key, "***"), words);
    return err(refusal(scope, "indexer_said", `${hostOf(url)} says: ${said}`, { host: hostOf(url), said }));
  };

// Blank, "N/A" or -1 is a site that does not know.
export const seedersIn = (text: string | undefined): number | undefined => {
  const count = text?.trim().replace(/^\d{1,3}(?:[,. ]\d{3})+$/, (n) => n.replace(/\D/g, ""));
  return count !== undefined && /^\d+$/.test(count) ? Number(count) : undefined;
};

export const ask = (scope: string, url: string, init: HttpInit = {}): RA<string> =>
  URL.canParse(url)
    ? getText(scope, url, init)
        .mapErr((f) => unreached(url, f))
        .andThen(readable(scope, url))
    : errAsync(refusal(scope, "indexer_bad_url", "not a web address"));

export const resultCheck = (name: string, word: string, releases: RA<Release[]>): Promise<Check> =>
  toCheck(name, releases, (rs) => `${rs.length} ${rs.length === 1 ? "result" : "results"} for "${word}"`).then(
    (check) =>
      releases.match(
        (rs): Check => (rs.length ? check : { ...check, ok: "warn", code: "indexer_no_results", params: { word } }),
        () => check,
      ),
  );
