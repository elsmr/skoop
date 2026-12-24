// Hardware video acceleration as ffmpeg exposes it: which backends this
// build and this machine could offer, how to open one, and the argument
// fragments a consumer (trickplay today, transcoding later) splices into its
// own command. Nothing here spawns; the adapter does.

export const KINDS = ["cuda", "vaapi", "qsv", "videotoolbox", "d3d11va"] as const;
export type Kind = (typeof KINDS)[number];
export type Mode = "auto" | "off" | Kind;

export type Hwaccel = {
  kind: Kind;
  // Render node (vaapi, qsv on Linux) or adapter index (cuda, d3d11va, qsv on
  // Windows); absent for videotoolbox.
  device?: string;
  // What the driver called itself when the device opened, for doctor.
  driver?: string;
};

export type Candidate = { kind: Kind; device?: string; problem?: string };

// `-skip_frame nokey` is honoured by the native decoders, whose hwaccel
// backends these are; `-hwaccel qsv` swaps in the *_qsv wrapper decoders,
// which decode every frame regardless.
export const keyframeOnly = (kind: Kind) => kind !== "qsv";

const SCALE: Record<Kind, string> = {
  cuda: "scale_cuda",
  vaapi: "scale_vaapi",
  qsv: "scale_qsv",
  videotoolbox: "scale_vt",
  d3d11va: "scale_d3d11",
};
const OUTPUT_FORMAT: Record<Kind, string> = {
  cuda: "cuda",
  vaapi: "vaapi",
  qsv: "qsv",
  videotoolbox: "videotoolbox_vld",
  d3d11va: "d3d11",
};

// Names out of `ffmpeg -hwaccels` / `ffmpeg -filters`.
export const hwaccelNames = (out: string) =>
  new Set(
    out
      .split("\n")
      .slice(1)
      .map((l) => l.trim())
      .filter(Boolean),
  );
export const filterNames = (out: string) =>
  new Set(Array.from(out.matchAll(/^\s*[\w.]+\s+(\w+)\s+\S+->\S+/gm), (m) => m[1] ?? ""));

// What is worth trying, best first. A GPU with both wins on decode speed
// with cuda; on Intel, vaapi beats qsv for keyframe-only work (see above),
// and qsv rides on the same node anyway. One candidate per render node, so a
// box with two GPUs gets both tried. On Windows d3d11va decodes on any
// vendor's GPU and, since FFmpeg 8.0, scales there too (scale_d3d11), so it
// goes first; the bundled build has no qsv, and qsv and cuda are only for a
// user's own ffmpeg where d3d11va failed. Neither uses render nodes there.
const ORDER: Partial<Record<NodeJS.Platform, Kind[]>> = {
  darwin: ["videotoolbox"],
  win32: ["d3d11va", "qsv", "cuda"],
};
const onRenderNode = (kind: Kind, platform: NodeJS.Platform) =>
  kind === "vaapi" || (kind === "qsv" && platform !== "win32");

export const candidates = (o: {
  mode: Mode;
  device?: string;
  hwaccels: Set<string>;
  filters: Set<string>;
  platform: NodeJS.Platform;
  drmNodes: string[];
}): Candidate[] => {
  if (o.mode === "off") return [];
  const order = ORDER[o.platform] ?? ["cuda", "vaapi", "qsv"];
  const kinds = o.mode === "auto" ? order : order.includes(o.mode) ? [o.mode] : [];
  // A device only means something for the kind it was written for.
  const device = o.mode === "auto" ? undefined : o.device;
  return kinds
    .filter((k) => o.hwaccels.has(k))
    .flatMap((kind): Candidate[] => {
      const missing = [SCALE[kind], "hwdownload"].filter((f) => !o.filters.has(f));
      const problem = missing.length
        ? `ffmpeg lists ${kind} but lacks the ${missing.join(", ")} filter${missing.length > 1 ? "s" : ""}; this build cannot scale on the GPU`
        : undefined;
      if (kind === "videotoolbox") return [{ kind, problem }];
      if (!onRenderNode(kind, o.platform)) return [{ kind, device, problem }];
      const nodes = device ? [device] : o.drmNodes;
      return nodes.length
        ? nodes.map((node) => ({ kind, device: node, problem }))
        : [
            {
              kind,
              problem: problem ?? "no /dev/dri/renderD* node: no GPU, no driver, or Docker without --device /dev/dri",
            },
          ];
    });
};

// The device string `-init_hw_device` takes; `hw` is the name every consumer refers to.
const deviceSpec = (c: Pick<Hwaccel, "kind" | "device">) =>
  c.kind === "qsv"
    ? `qsv=hw${c.device ? `,child_device=${c.device}` : ""}`
    : `${c.kind}=hw${c.device ? `:${c.device}` : ""}`;

// Opens the device and pushes one black frame through, so a driver that
// loads but cannot start a session fails here rather than on a real file.
export const probeArgs = (c: Pick<Hwaccel, "kind" | "device">) =>
  `-v verbose -hide_banner -nostdin -init_hw_device ${deviceSpec(c)} -f lavfi -i nullsrc=s=1x1:d=0.1 -f null -`.split(
    " ",
  );

// libva names its driver, d3d11va the adapter it picked.
export const driverOf = (stderr: string) =>
  /VAAPI driver: (.+?)\.?$|Using device \w+:\w+ \((.+)\)\.?$/m.exec(stderr)?.slice(1).find(Boolean)?.trim();

// Decode on the device, keep frames there for the filters that follow.
export const decodeArgs = (hw: Hwaccel) => [
  "-init_hw_device",
  deviceSpec(hw),
  "-hwaccel",
  hw.kind,
  "-hwaccel_output_format",
  OUTPUT_FORMAT[hw.kind],
  "-filter_hw_device",
  "hw",
];

// Scale on the device, then bring the (small) result back for software
// filters. cuda, vaapi and qsv convert to 8-bit on the GPU. scale_vt cannot,
// and scale_d3d11's 10-to-8-bit conversion is up to the driver's video
// processor, so for those a 10-bit source downloads as p010 and is converted
// after (`pixFmt` is the source's, from ffprobe). scale_d3d11 has no w/h
// aliases and no default format.
export const scaleFilter = (hw: Hwaccel, width: number, pixFmt?: string) => {
  const sw = /10/.test(pixFmt ?? "") ? "p010le" : "nv12";
  if (hw.kind === "videotoolbox") return `scale_vt=w=${width}:h=-2,hwdownload,format=${sw}`;
  if (hw.kind === "d3d11va") return `scale_d3d11=width=${width}:height=-2:format=${sw},hwdownload,format=${sw}`;
  return `${SCALE[hw.kind]}=w=${width}:h=-2:format=nv12,hwdownload,format=nv12`;
};

// What ffmpeg's complaint means in terms of something the user can install,
// mount or chmod. Falls back to ffmpeg's own last line, always on Windows,
// where the rules' packages, groups and Docker flags mean nothing.
export const hint = (c: Candidate, stderr: string, platform: NodeJS.Platform): string => {
  const where = c.device ? ` ${c.device}` : "";
  const cuda: [RegExp, string][] = [
    [
      /libcuda\.so|Cannot load cuda|Could not dynamically load cuda/i,
      "NVIDIA driver not visible: install it; in Docker run with --gpus all",
    ],
    [/libnvcuvid|nvcuvid/i, "NVDEC library missing: in Docker set NVIDIA_DRIVER_CAPABILITIES=video,compute,utility"],
    [
      /NO_DEVICE|no CUDA-capable device|Cannot find a CUDA device/i,
      "no NVIDIA GPU visible: in Docker run with --gpus all",
    ],
  ];
  const va: [RegExp, string][] = [
    [
      /No such file|Cannot open a device|Failed to open/i,
      `no render node at${where}: no GPU driver loaded, or Docker without --device /dev/dri`,
    ],
    [/Permission denied/i, `cannot open${where}: add the skoop user to the render (or video) group`],
    [/Cannot load libva|libva\.so/i, "libva missing: install libva2 (Debian/Ubuntu) or libva (Fedora/Arch)"],
    [
      /Failed to initialise VAAPI|vaInitialize|unknown libva error|no driver/i,
      `libva found no driver for${where}: install intel-media-va-driver-non-free (Intel Gen 8+), i965-va-driver (older Intel) or mesa-va-drivers (AMD); in Docker, use the default image or the intel or amd variant, not slim`,
    ],
  ];
  const qsv: [RegExp, string][] = [
    ...va,
    [
      /MFX session|Error initializing|oneVPL|libmfx|libvpl/i,
      "Intel media runtime missing: install libvpl2 + intel-media-va-driver-non-free (or libmfx1 for Gen 11 and older)",
    ],
  ];
  const rules = platform === "win32" ? [] : { cuda, vaapi: va, qsv, videotoolbox: [], d3d11va: [] }[c.kind];
  const known = rules.find(([re]) => re.test(stderr))?.[1];
  const last = stderr
    .split("\n")
    .map((l) => l.replace(/^\[[^\]]*\]\s*/, "").trim())
    .filter((l) => l && !l.startsWith("Exiting with exit code"))
    .at(-1);
  return known ?? last ?? `${c.kind} failed to open`;
};

// One line per candidate that did not open, for doctor and the log.
export const describeRejected = (xs: { candidate: Candidate; problem: string }[]) =>
  xs.map(({ candidate: c, problem }) => `${c.kind}${c.device ? ` ${c.device}` : ""}: ${problem}`).join("; ");
