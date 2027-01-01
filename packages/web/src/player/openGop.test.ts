import { expect, test } from "bun:test";
import { idrOnly, startable } from "./openGop";

const ffmpeg = Bun.which("ffmpeg") ?? "";
const filmed = test.skipIf(!ffmpeg || !Bun.which("ffprobe"));

// Ten seconds of open GOPs, remuxed as the daemon does it (api media.ts): a moof and mdat per keyframe.
// Without B-frames no frame is shown before the CRA it follows.
const clip = async (bframes: number) => {
  const gen = Bun.spawn(
    `${ffmpeg} -v error -f lavfi -i testsrc2=size=128x128:rate=24:duration=10 -f lavfi -i sine=duration=10
      -c:v libx265 -preset ultrafast -c:a aac -tag:v hvc1 -output_ts_offset 1 -use_editlist 0
      -x265-params keyint=97:min-keyint=97:scenecut=0:open-gop=1:bframes=${bframes}:b-adapt=0:log-level=error
      -movflags frag_keyframe+delay_moov+default_base_moof+frag_discont -f mp4 pipe:1`.split(/\s+/),
    { stderr: "pipe" },
  );
  const bytes = new Uint8Array(await new Response(gen.stdout).arrayBuffer());
  expect(await gen.exited).toBe(0);
  const dv = new DataView(bytes.buffer);
  const starts: number[] = [];
  for (let at = 0; at < bytes.length; at += dv.getUint32(at))
    if (new TextDecoder().decode(bytes.subarray(at + 4, at + 8)) === "moof") starts.push(at);
  return {
    init: bytes.slice(0, starts[0]),
    pieces: starts.map((at, i) => bytes.slice(at, starts[i + 1]).buffer),
  };
};

type Packet = { pts: number; dts: number; types: number[]; data: Uint8Array };

// What ffprobe finds in the pieces: each packet, a video one with the types of its NAL units.
const packets = async (init: Uint8Array<ArrayBuffer>, pieces: ArrayBuffer[], track = "v"): Promise<Packet[]> => {
  const p = Bun.spawn(
    `ffprobe -v error -select_streams ${track} -show_packets -show_data -show_entries packet=pts,dts,data -of json -`.split(
      " ",
    ),
    { stdin: new Blob([init, ...pieces]), stderr: "pipe" },
  );
  const { packets: found } = await new Response(p.stdout).json();
  return found.map((k: { pts: number; dts: number; data: string }) => {
    const hex = k.data.split("\n").map((l) => l.slice(10, 49).replaceAll(" ", ""));
    const data = Uint8Array.fromHex(hex.join(""));
    const dv = new DataView(data.buffer);
    const types: number[] = [];
    if (track === "v")
      for (let at = 0; at < data.length; at += 4 + dv.getUint32(at)) types.push((dv.getUint8(at + 4) >> 1) & 63);
    return { pts: k.pts, dts: k.dts, types, data };
  });
};
const idr = (p: Packet) => p.types.some((t) => t === 19 || t === 20);
const rasl = (p: Packet) => p.types.some((t) => t === 8 || t === 9);

filmed(
  "a piece that opens on a CRA frame with frames that need the piece before gets a start those Firefoxes take",
  async () => {
    const { init, pieces } = await clip(4);
    const piece = pieces.slice(1, 2);
    const before = await packets(init, piece);
    expect(before[0]?.types).toContain(21);
    expect(before.some(rasl)).toBe(true);
    expect(before.some(idr)).toBe(false);

    const after = await packets(init, piece.map(startable));
    const from = after.findIndex(idr);
    expect(from).toBeGreaterThan(0);
    expect(after[from]?.types).toContain(21);
    expect(after.slice(from).some(rasl)).toBe(false);
    // Every frame is still there, one of them twice, and no two share a time.
    expect(after).toHaveLength(before.length + 1);
    expect(new Set(after.map((p) => p.pts)).size).toBe(after.length);
    expect(after.map((p) => p.dts)).toEqual(after.map((p) => p.dts).toSorted((a, b) => a - b));
    // Without the one that came twice, they are the frames of the file.
    expect(after.toSpliced(from, 1).map((p) => [p.pts, p.data])).toEqual(before.map((p) => [p.pts, p.data]));
    expect(await packets(init, piece.map(startable), "a")).toEqual(await packets(init, piece, "a"));
  },
);

filmed("a CRA frame that nothing before it depends on is marked where it is", async () => {
  const { init, pieces } = await clip(0);
  const piece = pieces.slice(1, 2);
  const before = await packets(init, piece);
  const after = await packets(init, piece.map(startable));
  expect(after.map((p) => p.pts)).toEqual(before.map((p) => p.pts));
  expect(after.map(idr)).toEqual(before.map((_, i) => i === 0));
});

filmed("two fragments in one piece both get their start, and the rest is left alone", async () => {
  const { init, pieces } = await clip(4);
  const [idrFirst = new ArrayBuffer(), ...cra] = pieces;
  const both = new Uint8Array(await new Blob(cra.slice(0, 2)).arrayBuffer()).buffer;
  expect((await packets(init, [startable(both)])).filter(idr)).toHaveLength(2);
  expect(new Uint8Array(startable(idrFirst))).toEqual(new Uint8Array(idrFirst));
  const text = new TextEncoder().encode("not a film at all").buffer;
  expect(startable(text)).toEqual(text);
});

test("only the Firefox versions with the fault, and only on a Mac", () => {
  const ua = (os: string, v: number) => `Mozilla/5.0 (${os}; rv:${v}.0) Gecko/20100101 Firefox/${v}.0`;
  const mac = "Macintosh; Intel Mac OS X 10.15";
  expect([153, 154, 163, 164].map((v) => idrOnly(ua(mac, v)))).toEqual([false, true, true, false]);
  expect(idrOnly(ua("Windows NT 10.0; Win64; x64", 162))).toBe(false);
  expect(
    idrOnly("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/155.0.0.0 Safari/537.36"),
  ).toBe(false);
});
