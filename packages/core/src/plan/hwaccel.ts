// Hardware video acceleration as ffmpeg exposes it: which backends this
// build and this machine could offer, how to open one, and the argument
// fragments a consumer (trickplay today, transcoding later) splices into its
// own command. Nothing here spawns; the adapter does.

export const KINDS = ["cuda", "vaapi", "qsv", "videotoolbox"] as const;
export type Kind = (typeof KINDS)[number];
export type Mode = "auto" | "off" | Kind;

export type Hwaccel = {
  kind: Kind;
  // Render node (vaapi, qsv) or adapter index (cuda); absent for videotoolbox.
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
};
const OUTPUT_FORMAT: Record<Kind, string> = {
  cuda: "cuda",
  vaapi: "vaapi",
  qsv: "qsv",
  videotoolbox: "videotoolbox_vld",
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
// box with two GPUs gets both tried.
export const candidates = (o: {
  mode: Mode;
  device?: string;
  hwaccels: Set<string>;
  filters: Set<string>;
  platform: NodeJS.Platform;
  drmNodes: string[];
}): Candidate[] => {
  if (o.mode === "off") return [];
  const order: Kind[] = o.platform === "darwin" ? ["videotoolbox"] : ["cuda", "vaapi", "qsv"];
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
      if (kind === "cuda") return [{ kind, device, problem }];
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

export const driverOf = (stderr: string) => /VAAPI driver: (.+?)\.?$/m.exec(stderr)?.[1]?.trim();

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
// filters. Every backend but VideoToolbox converts to 8-bit on the GPU;
// scale_vt cannot, so a 10-bit source downloads as p010 and is converted
// after (`pixFmt` is the source's, from ffprobe).
export const scaleFilter = (hw: Hwaccel, width: number, pixFmt?: string) =>
  hw.kind === "videotoolbox"
    ? `scale_vt=w=${width}:h=-2,hwdownload,format=${/10/.test(pixFmt ?? "") ? "p010le" : "nv12"}`
    : `${SCALE[hw.kind]}=w=${width}:h=-2:format=nv12,hwdownload,format=nv12`;

// What ffmpeg's complaint means in terms of something the user can install,
// mount or chmod. Falls back to ffmpeg's own last line.
export const hint = (c: Candidate, stderr: string): string => {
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
  const rules = { cuda, vaapi: va, qsv, videotoolbox: [] }[c.kind];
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
