import { expect, test } from "bun:test";
import { candidates, decodeArgs, filterNames, hint, hwaccelNames, probeArgs, scaleFilter } from "./hwaccel";

const HWACCELS = "Hardware acceleration methods:\nvdpau\ncuda\nvaapi\nqsv\ndrm\nopencl\nvulkan\n";
const FILTERS = [
  "Filters:",
  "  T.. = Timeline support",
  "  ... = ...",
  " ... scale             V->V       Scale the input video size and/or convert the image format.",
  " ... scale_cuda        V->V       GPU accelerated video resizer",
  " ... scale_vaapi       V->V       Scale to/from VAAPI surfaces.",
  " ... scale_vt          V->V       Scale Videotoolbox frames",
  " ... hwdownload        V->V       Download a hardware frame to a normal frame",
  " ... hwupload          V->V       Upload a normal frame to a hardware frame",
].join("\n");

const linux = {
  mode: "auto" as const,
  hwaccels: hwaccelNames(HWACCELS),
  filters: filterNames(FILTERS),
  platform: "linux" as const,
  drmNodes: ["/dev/dri/renderD128"],
};

test("names: hwaccels and filters out of ffmpeg's listings", () => {
  expect([...linux.hwaccels]).toEqual(["vdpau", "cuda", "vaapi", "qsv", "drm", "opencl", "vulkan"]);
  expect(linux.filters).toEqual(new Set(["scale", "scale_cuda", "scale_vaapi", "scale_vt", "hwdownload", "hwupload"]));
});

test("candidates: cuda before vaapi per render node; qsv listed but unscalable carries its problem", () => {
  expect(candidates({ ...linux, drmNodes: ["/dev/dri/renderD128", "/dev/dri/renderD129"] })).toEqual([
    { kind: "cuda", device: undefined, problem: undefined },
    { kind: "vaapi", device: "/dev/dri/renderD128", problem: undefined },
    { kind: "vaapi", device: "/dev/dri/renderD129", problem: undefined },
    { kind: "qsv", device: "/dev/dri/renderD128", problem: expect.stringContaining("lacks the scale_qsv filter") },
    { kind: "qsv", device: "/dev/dri/renderD129", problem: expect.stringContaining("lacks the scale_qsv filter") },
  ]);
});

test("candidates: no render node is a problem to report, not silence", () => {
  const [, vaapi] = candidates({ ...linux, drmNodes: [] });
  expect(vaapi).toEqual({ kind: "vaapi", problem: expect.stringContaining("--device /dev/dri") });
});

test("candidates: an explicit mode tries only that kind on its device; off tries nothing", () => {
  expect(candidates({ ...linux, mode: "vaapi", device: "/dev/dri/renderD129" })).toEqual([
    { kind: "vaapi", device: "/dev/dri/renderD129", problem: undefined },
  ]);
  expect(candidates({ ...linux, mode: "videotoolbox" })).toEqual([]);
  expect(candidates({ ...linux, mode: "off" })).toEqual([]);
});

test("candidates: macOS is videotoolbox or nothing, a device is ignored under auto", () => {
  const mac = { ...linux, platform: "darwin" as const, hwaccels: new Set(["videotoolbox"]), device: "/dev/x" };
  expect(candidates(mac)).toEqual([{ kind: "videotoolbox", problem: undefined }]);
  expect(candidates({ ...mac, hwaccels: new Set<string>() })).toEqual([]);
});

test("args: qsv names its child device, the rest take the device inline", () => {
  expect(probeArgs({ kind: "qsv", device: "/dev/dri/renderD128" })).toContain(
    "qsv=hw,child_device=/dev/dri/renderD128",
  );
  expect(probeArgs({ kind: "cuda", device: "0" })).toContain("cuda=hw:0");
  expect(probeArgs({ kind: "videotoolbox" })).toContain("videotoolbox=hw");
  expect(decodeArgs({ kind: "videotoolbox" })).toEqual([
    "-init_hw_device",
    "videotoolbox=hw",
    "-hwaccel",
    "videotoolbox",
    "-hwaccel_output_format",
    "videotoolbox_vld",
    "-filter_hw_device",
    "hw",
  ]);
  expect(scaleFilter({ kind: "videotoolbox" }, 240, "yuv420p")).toBe("scale_vt=w=240:h=-2,hwdownload,format=nv12");
  expect(scaleFilter({ kind: "videotoolbox" }, 240, "yuv420p10le")).toBe(
    "scale_vt=w=240:h=-2,hwdownload,format=p010le",
  );
  expect(scaleFilter({ kind: "vaapi" }, 240, "yuv420p10le")).toBe(
    "scale_vaapi=w=240:h=-2:format=nv12,hwdownload,format=nv12",
  );
  expect(scaleFilter({ kind: "cuda" }, 240)).toBe("scale_cuda=w=240:h=-2:format=nv12,hwdownload,format=nv12");
});

test("hint: ffmpeg's complaint becomes the package, mount or group to fix", () => {
  const va = { kind: "vaapi" as const, device: "/dev/dri/renderD128" };
  expect(hint(va, "[AVHWDeviceContext @ 0x1] Cannot open a device: No such file or directory")).toContain(
    "--device /dev/dri",
  );
  expect(hint(va, "Permission denied")).toContain("render (or video) group");
  const noDriver = hint(va, "Failed to initialise VAAPI connection: -1 (unknown libva error).");
  expect(noDriver).toContain("intel-media-va-driver-non-free");
  expect(noDriver).toContain("not slim");
  expect(hint({ kind: "cuda" }, "Cannot load libcuda.so.1")).toContain("--gpus all");
  expect(hint({ kind: "cuda" }, "Cannot load libnvcuvid.so.1")).toContain("NVIDIA_DRIVER_CAPABILITIES");
  expect(hint({ kind: "vaapi" }, "[x @ 0x1] something odd\nExiting with exit code -12\n")).toBe("something odd");
  expect(hint({ kind: "videotoolbox" }, "")).toBe("videotoolbox failed to open");
});
