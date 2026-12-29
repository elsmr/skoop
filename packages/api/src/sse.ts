import { attempt } from "@skoop/std/result";

type Client = { to: ReadableStreamDefaultController<Uint8Array>; live: () => boolean };

const encoder = new TextEncoder();

// One fan-out channel. A client that has gone away surfaces as an enqueue
// failure and is dropped there; the abort signal covers the polite case.
// `greet` is what a client that just connected needs to hear, since it missed every earlier publish.
export const channel = (greet: () => readonly (readonly [string, unknown])[] = () => []) => {
  const clients = new Set<Client>();
  const end = (c: Client) => {
    clients.delete(c);
    attempt("sse", () => c.to.close());
  };
  // Asked each time: a stream outlasts the check it was opened with, and must not outlast the sign-in.
  const send = (c: Client, text: string) => {
    if (!c.live()) return end(c);
    attempt("sse", () => c.to.enqueue(encoder.encode(text))).mapErr(() => clients.delete(c));
  };
  const frame = (event: string, data: unknown) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  const publish = (event: string, data: unknown) => {
    const msg = frame(event, data);
    for (const c of clients) send(c, msg);
  };
  const heartbeat = setInterval(() => {
    for (const c of clients) send(c, ": ping\n\n");
  }, 30_000);
  const handler = (req: Request, live: () => boolean = () => true) =>
    new Response(
      new ReadableStream<Uint8Array>({
        start: (to) => {
          const c = { to, live };
          clients.add(c);
          send(c, ": connected\n\n");
          for (const [event, data] of greet()) send(c, frame(event, data));
          req.signal.addEventListener("abort", () => end(c));
        },
        cancel: () => undefined,
      }),
      { headers: { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" } },
    );
  return { handler, publish, size: () => clients.size, close: () => clearInterval(heartbeat) };
};
