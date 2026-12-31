import type { TorrentReader } from "@skoop/contract";
import { redact } from "@skoop/core";
import { fromSafe, okAsync, type RA } from "@skoop/std/result";

// A read resolves only once every byte it asks for is on disk, so a chunk is
// kept well under a piece: a player gets the head of a file the moment the
// first piece lands instead of waiting for the first megabyte.
const CHUNK = 64 * 1024;

// One chunk per pull, so a paused player leaves the read waiting instead of
// draining the file into memory.
const body = (r: TorrentReader, from: number, to: number) => {
  const state = { at: from };
  const source: UnderlyingDefaultSource<Uint8Array> = {
    pull: async (c) => {
      const got = await (state.at < to ? r.read(state.at, Math.min(CHUNK, to - state.at)) : okAsync(new Uint8Array()));
      if (got.isErr()) {
        c.error(new Error(got.error.message));
        return r.close();
      }
      if (got.value.length === 0) {
        c.close();
        return r.close();
      }
      state.at += got.value.length;
      c.enqueue(got.value);
    },
    cancel: () => r.close(),
  };
  return new ReadableStream(source);
};

// The reader as an HTTP response honouring a `Range` header (one range,
// `bytes=a-b` or `bytes=a-`); the reader is closed when the body is done.
export const rangeResponse = (
  r: TorrentReader,
  range: string | null,
  headers: Record<string, string> = {},
  head = false,
): Response => {
  const parsed = /^bytes=(\d+)-(\d*)$/.exec(range ?? "");
  // `bytes=5-3` is not a range (RFC 9110 §14.1.1): the whole file is the answer.
  const m = parsed && (parsed[2] === "" || Number(parsed[2]) >= Number(parsed[1])) ? parsed : undefined;
  const from = m ? Number(m[1]) : 0;
  const to = m?.[2] ? Math.min(Number(m[2]) + 1, r.size) : r.size;
  if (m && from >= r.size) {
    void r.close().catch(() => {});
    return new Response(null, { status: 416, headers: { ...headers, "Content-Range": `bytes */${r.size}` } });
  }
  if (head) void r.close().catch(() => {});
  return new Response(head ? null : body(r, from, to), {
    status: m ? 206 : 200,
    headers: {
      ...headers,
      "Accept-Ranges": "bytes",
      "Content-Length": String(to - from),
      ...(m ? { "Content-Range": `bytes ${from}-${to - 1}/${r.size}` } : {}),
    },
  });
};

// ffmpeg and ffprobe seek in a file or over HTTP, nothing else; a file still
// downloading is neither, so they read it from here. Loopback only, an
// ephemeral port and a secret minted per process: nothing outside this host
// can reach it, and nothing on it without the secret. The secret is in
// ffmpeg's command line, which `ps` shows on this host, and out of every log
// line (`redact`). Started on first use.
// `?below=n` serves the file as if it ended at byte n: a reader that must not
// wait for pieces sees the end of the file instead.
export const loopback = () => {
  const secret = crypto.randomUUID();
  redact(secret);
  const tokenOf = (id: string) => Bun.hash(id).toString(36);
  const opens = new Map<string, () => RA<TorrentReader>>();
  const state: { server?: Bun.Server<unknown> } = {};
  const start = () =>
    Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      idleTimeout: 0,
      routes: {
        "/:secret/:token": (req) => {
          const open = req.params.secret === secret ? opens.get(req.params.token) : undefined;
          const below = Number(new URL(req.url).searchParams.get("below") ?? Number.POSITIVE_INFINITY);
          return open
            ? open().match(
                (r) =>
                  rangeResponse(
                    below < r.size ? { ...r, size: below } : r,
                    req.headers.get("range"),
                    {},
                    req.method === "HEAD",
                  ),
                (f) => new Response(f.message, { status: 404 }),
              )
            : new Response(null, { status: 404 });
        },
      },
      fetch: () => new Response(null, { status: 404 }),
    });
  return {
    // `id` names the bytes; the URL stays the same for the process.
    url: (id: string, open: () => RA<TorrentReader>) => {
      const token = tokenOf(id);
      opens.set(token, open);
      const server = state.server ?? start();
      state.server = server;
      return `http://127.0.0.1:${server.port}/${secret}/${token}`;
    },
    forget: (id: string) => void opens.delete(tokenOf(id)),
    stop: () => void fromSafe(Promise.resolve(state.server?.stop(true))),
  };
};
