import { expect, test } from "bun:test";
import { join } from "node:path";
import { type Box, boxes } from "./mp4";

// 8 s synthetic clip, keyframes at 0/2/4/6 with a 0.4 s reorder delay, cut
// with the daemon's flags (offset 0.4) from `-ss 2`: ffmpeg lands one GOP
// early, so the first fragment is at 0.
const FIXTURE = join(import.meta.dir, "fixtures/frag.mp4");

const chunked = (bytes: Uint8Array<ArrayBuffer>, size: number) =>
  new ReadableStream<Uint8Array<ArrayBuffer>>({
    start: (c) => {
      for (let o = 0; o < bytes.length; o += size) c.enqueue(bytes.subarray(o, o + size));
      c.close();
    },
  });

test("boxes: init once, one fragment per GOP with absolute pts, regardless of chunking", async () => {
  const bytes = new Uint8Array(await Bun.file(FIXTURE).arrayBuffer());
  for (const size of [7, 1000, bytes.length]) {
    const out: Box[] = await Array.fromAsync(boxes(chunked(bytes, size)));
    expect(out.map((b) => b.kind)).toEqual(["init", "fragment", "fragment", "fragment", "fragment"]);
    expect(out.flatMap((b) => (b.kind === "fragment" ? [b.pts] : []))).toEqual([0.4, 2.4, 4.4, 6.4]);
    // Everything but the mfra trailer ffmpeg appends.
    const mfra = new DataView(bytes.buffer).getUint32(bytes.length - 4);
    expect(
      out.reduce(
        (n, b) =>
          n + (b.kind === "error" ? 0 : b.kind === "init" ? b.bytes.length : b.parts.reduce((m, p) => m + p.length, 0)),
        0,
      ),
    ).toBe(bytes.length - mfra);
    const init = out[0];
    expect(init?.kind === "init" && String.fromCharCode(...init.bytes.subarray(4, 8))).toBe("ftyp");
  }
});

test("boxes: a stream without a video track is an error box", async () => {
  const bytes = new Uint8Array(await Bun.file(FIXTURE).arrayBuffer());
  // Corrupt the handler type so no track reads as video.
  const text = new TextDecoder("latin1").decode(bytes);
  const at = text.indexOf("vide");
  const broken = bytes.slice();
  broken.set([0x78, 0x78, 0x78, 0x78], at);
  const out = await Array.fromAsync(boxes(chunked(broken, 4096)));
  expect(out).toEqual([{ kind: "error", message: "fragmented MP4 has no video track" }]);
});

test("boxes: a consumer that returns early cancels the source", async () => {
  const bytes = new Uint8Array(await Bun.file(FIXTURE).arrayBuffer());
  let cancelled = false;
  const src = new ReadableStream<Uint8Array<ArrayBuffer>>({
    start: (c) => c.enqueue(bytes),
    cancel: () => {
      cancelled = true;
    },
  });
  const gen = boxes(src);
  expect((await gen.next()).value?.kind).toBe("init");
  await gen.return(undefined);
  expect(cancelled).toBe(true);
});
