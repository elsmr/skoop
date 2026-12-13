import { expect, test } from "bun:test";
import { chmod, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hwaccel } from "./hwaccel";
import "../test";

// An ffmpeg that knows cuda and vaapi, scales both, and opens only vaapi:
// cuda dies the way it does without a driver.
const fake = async () => {
  const dir = await mkdtemp(join(tmpdir(), "hw-"));
  const bin = join(dir, "ffmpeg");
  await writeFile(
    bin,
    `#!/bin/sh
case "$*" in
  *-hwaccels*) printf 'Hardware acceleration methods:\\ncuda\\nvaapi\\n' ;;
  *-filters*) printf ' ... scale_cuda V->V x\\n ... scale_vaapi V->V x\\n ... hwdownload V->V x\\n' ;;
  *cuda=hw*) echo "[AVHWDeviceContext @ 0x1] Cannot load libcuda.so.1" >&2; exit 1 ;;
  *vaapi=hw:/dev/dri/renderD128*) echo "[AVHWDeviceContext @ 0x1] VAAPI driver: Intel iHD driver for Intel(R) Gen Graphics - 24.1.0." >&2; exit 0 ;;
  *) echo "unexpected: $*" >&2; exit 2 ;;
esac
`,
  );
  await chmod(bin, 0o755);
  return bin;
};

// The fake ffmpeg is a shell script.
const posixShell = process.platform !== "win32";

test.skipIf(!posixShell)("detect: the first candidate that opens wins, the rest are kept with their hint", async () => {
  const a = hwaccel({ mode: "vaapi", device: "/dev/dri/renderD128" }, await fake(), "linux");
  const d = await a.detect();
  expect(d).toBeOk({
    active: {
      kind: "vaapi",
      device: "/dev/dri/renderD128",
      driver: "Intel iHD driver for Intel(R) Gen Graphics - 24.1.0",
    },
    rejected: [],
  });
  expect(await a.test()).toEqual({
    name: "hwaccel",
    ok: true,
    detail: "vaapi via Intel iHD driver for Intel(R) Gen Graphics - 24.1.0 on /dev/dri/renderD128",
  });
});

test.skipIf(!posixShell)("detect: a kind that fails warns with the fix, not a silent software run", async () => {
  const a = hwaccel({ mode: "cuda" }, await fake(), "linux");
  expect(await a.test()).toEqual({
    name: "hwaccel",
    ok: "warn",
    detail: "software only — cuda: NVIDIA driver not visible: install it; in Docker run with --gpus all",
  });
});

test("detect: off and no ffmpeg never spawn", async () => {
  expect(await hwaccel({ mode: "off" }, "/nonexistent").detect()).toBeOk({ rejected: [] });
  expect(await hwaccel({ mode: "auto" }, undefined).test()).toEqual({
    name: "hwaccel",
    ok: "warn",
    detail: "ffmpeg not found",
  });
});

const real = Bun.which("ffmpeg") ?? undefined;
test.skipIf(!real || process.platform !== "darwin")("detect: this Mac opens videotoolbox", async () => {
  const d = await hwaccel({ mode: "auto" }, real).detect();
  expect(d).toBeOk({ active: { kind: "videotoolbox", device: undefined, driver: undefined }, rejected: [] });
});
