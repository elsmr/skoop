import { watch } from "node:fs";
import { networkInterfaces } from "node:os";
import { compileMessages } from "./i18n";
import index from "./index.html";

// --hot reloads this file, not the messages; recompiling on edit is what lets HMR pick them up.
await compileMessages();
watch("messages", () => void compileMessages());

// HMR for the UI; everything else goes to a running daemon
// (SKOOP_HOME=.dev SKOOP_DAEMON__ORIGINS='["http://localhost:5173"]' bun run dev daemon,
// or the service). The daemon derives the browser's origin (OAuth issuer,
// redirect URI, cookies) from the forwarded headers, which it only reads
// once `origins` names this server.
const daemon = process.env.SKOOP_DAEMON ?? "http://127.0.0.1:5700";
const proxy = (req: Request, server: Bun.Server<unknown>) => {
  const url = new URL(req.url);
  // The SSE stream and a range read of a file still downloading must outlive Bun's 10s idle timeout.
  if (url.pathname === "/events" || url.pathname.startsWith("/media/")) server.timeout(req, 0);
  const headers = new Headers(req.headers);
  headers.set("x-forwarded-host", url.host);
  headers.set("x-forwarded-proto", url.protocol.replace(":", ""));
  const forwarded = new Request(daemon + url.pathname + url.search, req);
  // Pass gzip through as-is: inflating here would leave a Content-Encoding
  // header the browser then trusts.
  return fetch(new Request(forwarded, { headers, redirect: "manual" }), { decompress: false });
};

const server = Bun.serve({
  port: Number(process.env.PORT ?? 5173),
  development: { hmr: true, console: true },
  routes: {
    "/api/*": proxy,
    "/events": proxy,
    "/health": proxy,
    "/images/*": proxy,
    "/media/*": proxy,
    "/oauth/*": proxy,
    "/otel/*": proxy,
    "/.well-known/*": proxy,
    "/*": index,
  },
});
// Bun's dev server rejects Host headers that are not localhost or an IP
// (DNS-rebinding guard), so from another machine use the address, not the name.
const lan = Object.values(networkInterfaces())
  .flat()
  .filter((i) => i?.family === "IPv4" && !i.internal)
  .map((i) => `http://${i?.address}:${server.port}/`);
console.log(`web dev: ${server.url}  → api at ${daemon}`);
if (lan.length) console.log(`  from the LAN (by IP only): ${lan.join("  ")}`);
