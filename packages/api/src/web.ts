import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { extname } from "node:path";
import type { Config } from "@skoop/core";
import { originOf } from "./oauth";
import { acceptsEncoding, urlOf } from "./http";

const IMMUTABLE = "public, max-age=31536000, immutable";
// Precompressed siblings written by web/build.ts; brotli is only offered by
// browsers on https, so gzip covers plain-http LAN use.
const ENCODINGS: [string, string][] = [
  ["br", ".br"],
  ["gzip", ".gz"],
];
// A signed-in household's app, not a site: nothing here is for a search index.
const NO_ROBOTS = { "X-Robots-Tag": "noindex, nofollow" };
const ROBOTS_TXT = "User-agent: *\nDisallow: /\n";
// A year, the least HSTS preload lists accept; no `preload` since that is a
// one-way door for the domain and this is one host on it.
const HSTS = "max-age=31536000; includeSubDomains";
// Headers on the page. The policy names what the app is known to do: the
// theme snippet inline in index.html (by hash), hls.js's worker and
// MediaSource behind blob: URLs, subtitle bitmaps drawn to blob: and data:,
// and sonner's injected <style>. Everything else is this origin only. The
// stylesheet is announced in a Link header so a proxy that speaks Early
// Hints (103) can have the browser fetch it before this response arrives.
const pageHeaders = (indexHtml: string): Record<string, string> => {
  const inline = indexHtml.match(/<script>([\s\S]*?)<\/script>/)?.[1];
  const hash = inline ? ` 'sha256-${createHash("sha256").update(inline).digest("base64")}'` : "";
  // The built tag carries `crossorigin`; the hint must match it or the fetch is not reused.
  const css = indexHtml.match(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/)?.[1];
  return {
    ...NO_ROBOTS,
    ...(css ? { Link: `<${css}>; rel=preload; as=style; crossorigin` } : {}),
    "Cache-Control": "no-cache",
    "Content-Type": "text/html; charset=utf-8",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": [
      "default-src 'self'",
      `script-src 'self'${hash}`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' blob: data:",
      // The wordmark's font is inlined (web/src/shared/wordmark.css).
      "font-src 'self' data:",
      "media-src 'self' blob:",
      "worker-src blob:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'none'",
      "frame-ancestors 'none'",
      "form-action 'self'",
    ].join("; "),
  };
};

export const webApp = (webFiles: Record<string, string> | undefined, config: Config) => {
  // The web app is a handful of files, held in memory (they are inside the
  // binary; readFileSync reaches there, stat does not). It routes
  // client-side: a path with no extension gets the page, which must be
  // revalidated on every load (it names hashed assets) or an update ships to
  // nobody. Everything else is one of its files or a 404.
  const web =
    webFiles && "index.html" in webFiles
      ? Object.fromEntries(
          Object.entries(webFiles).map(([name, path]) => {
            const bytes = readFileSync(path);
            const etag = `W/"${createHash("sha256").update(bytes).digest("base64url").slice(0, 16)}"`;
            return [name, { bytes, etag, type: Bun.file(path).type }];
          }),
        )
      : undefined;
  const headersOfPage = pageHeaders(web?.["index.html"]?.bytes.toString() ?? "");
  // Only over TLS: HSTS on a plain-http origin is ignored, and a LAN address
  // reached both ways must not be told to stop answering on http.
  const hsts = (req: Request): Record<string, string> =>
    originOf(req, config.daemon.origins !== undefined).startsWith("https:")
      ? { "Strict-Transport-Security": HSTS }
      : {};
  const serve = (req: Request, name: string, headers: Record<string, string>) => {
    const file = web?.[name];
    if (!file) return undefined;
    const h = { "Content-Type": file.type, ...headers, ETag: file.etag };
    const fresh = (req.headers.get("if-none-match") ?? "").split(",").some((t) => t.trim() === file.etag);
    return fresh ? new Response(null, { status: 304, headers: h }) : new Response(file.bytes, { headers: h });
  };
  const asset = (req: Request, name: string): Response | undefined => {
    const type = web?.[name]?.type;
    if (!type) return undefined;
    // Asset names carry a content hash, so they can be cached forever.
    const headers = { ...NO_ROBOTS, "Cache-Control": IMMUTABLE, Vary: "Accept-Encoding" };
    const encoded = ENCODINGS.filter(([enc]) => acceptsEncoding(req, enc))
      .map(([enc, ext]) => serve(req, name + ext, { ...headers, "Content-Encoding": enc, "Content-Type": type }))
      .find((r) => r);
    return encoded ?? serve(req, name, headers);
  };
  const fallback = async (req: Request): Promise<Response> => {
    const { pathname } = urlOf(req);
    if (web !== undefined && req.method === "GET") {
      const found =
        extname(pathname) === ""
          ? serve(req, "index.html", { ...headersOfPage, ...hsts(req) })
          : asset(req, pathname.slice(1));
      if (found) return found;
    }
    return new Response("not found", { status: 404 });
  };
  return {
    present: web !== undefined,
    fallback,
    routes: {
      "/robots.txt": () =>
        new Response(ROBOTS_TXT, {
          headers: {
            ...NO_ROBOTS,
            "Content-Type": "text/plain; charset=utf-8",
            "Cache-Control": "public, max-age=86400",
          },
        }),
    },
  };
};
