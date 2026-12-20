import { expect, test } from "bun:test";
import { candidates, decodeArgs, driverOf, filterNames, hint, hwaccelNames, probeArgs, scaleFilter } from "./hwaccel";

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

test("candidates: Windows tries d3d11va, qsv, cuda, none on a render node, and checks for scale_d3d11", () => {
  const win = {
    ...linux,
    platform: "win32" as const,
    hwaccels: new Set(["cuda", "dxva2", "qsv", "d3d11va", "vaapi"]),
    filters: new Set(["scale_d3d11", "scale_cuda", "scale_qsv", "hwdownload"]),
    drmNodes: [],
  };
  expect(candidates(win)).toEqual([
    { kind: "d3d11va", device: undefined, problem: undefined },
    { kind: "qsv", device: undefined, problem: undefined },
    { kind: "cuda", device: undefined, problem: undefined },
  ]);
  expect(candidates({ ...win, filters: new Set(["hwdownload"]) })[0]).toEqual({
    kind: "d3d11va",
    device: undefined,
    problem: expect.stringContaining("lacks the scale_d3d11 filter"),
  });
  expect(candidates({ ...win, mode: "qsv", device: "1" })).toEqual([{ kind: "qsv", device: "1", problem: undefined }]);
  expect(candidates({ ...win, mode: "vaapi" })).toEqual([]);
  expect(candidates({ ...linux, hwaccels: new Set(["d3d11va"]) })).toEqual([]);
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
  expect(probeArgs({ kind: "d3d11va", device: "1" })).toContain("d3d11va=hw:1");
  expect(decodeArgs({ kind: "d3d11va" })).toContain("d3d11");
  expect(scaleFilter({ kind: "d3d11va" }, 240, "yuv420p")).toBe(
    "scale_d3d11=width=240:height=-2:format=nv12,hwdownload,format=nv12",
  );
  expect(scaleFilter({ kind: "d3d11va" }, 240, "yuv420p10le")).toBe(
    "scale_d3d11=width=240:height=-2:format=p010le,hwdownload,format=p010le",
  );
  expect(scaleFilter({ kind: "cuda" }, 240)).toBe("scale_cuda=w=240:h=-2:format=nv12,hwdownload,format=nv12");
});

test("hint: ffmpeg's complaint becomes the package, mount or group to fix", () => {
  const va = { kind: "vaapi" as const, device: "/dev/dri/renderD128" };
  expect(hint(va, "[AVHWDeviceContext @ 0x1] Cannot open a device: No such file or directory", "linux")).toContain(
    "--device /dev/dri",
  );
  expect(hint(va, "Permission denied", "linux")).toContain("render (or video) group");
  const noDriver = hint(va, "Failed to initialise VAAPI connection: -1 (unknown libva error).", "linux");
  expect(noDriver).toContain("intel-media-va-driver-non-free");
  expect(noDriver).toContain("not slim");
  expect(hint({ kind: "cuda" }, "Cannot load libcuda.so.1", "linux")).toContain("--gpus all");
  expect(hint({ kind: "cuda" }, "Cannot load libnvcuvid.so.1", "linux")).toContain("NVIDIA_DRIVER_CAPABILITIES");
  expect(hint({ kind: "vaapi" }, "[x @ 0x1] something odd\nExiting with exit code -12\n", "linux")).toBe(
    "something odd",
  );
  expect(hint({ kind: "videotoolbox" }, "", "linux")).toBe("videotoolbox failed to open");
  expect(hint({ kind: "cuda" }, "[AVHWDeviceContext @ 0x1] Cannot find a CUDA device", "win32")).toBe(
    "Cannot find a CUDA device",
  );
});

test("driverOf: the libva driver, or the adapter d3d11va picked", () => {
  expect(driverOf("[AVHWDeviceContext @ 0x1] VAAPI driver: Intel iHD driver - 24.1.0.")).toBe(
    "Intel iHD driver - 24.1.0",
  );
  expect(driverOf("[AVHWDeviceContext @ 0x1] Using device 10de:2484 (NVIDIA GeForce RTX 3070).")).toBe(
    "NVIDIA GeForce RTX 3070",
  );
  expect(driverOf("nothing")).toBeUndefined();
});
