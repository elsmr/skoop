import { expect, test } from "bun:test";
import { parseConfig, publicUrl } from "./index";

const cfg = (daemon: Record<string, unknown>) =>
  parseConfig({ library: { movies: "/m", shows: "/s" }, daemon })._unsafeUnwrap();

test("publicUrl: first origin wins, an explicit listen host is kept, 0.0.0.0 becomes a reachable address", () => {
  expect(publicUrl(cfg({ origins: ["https://skoop.example.com/", "http://10.0.0.2:7788"] }))).toBe(
    "https://skoop.example.com",
  );
  expect(publicUrl(cfg({ listen: "192.168.1.5:7788" }))).toBe("http://192.168.1.5:7788");
  expect(publicUrl(cfg({ listen: "0.0.0.0:7788" }))).toMatch(/^http:\/\/(\d+\.\d+\.\d+\.\d+|localhost):7788$/);
  expect(publicUrl(cfg({ listen: "0.0.0.0:7788" }))).not.toContain("0.0.0.0");
});
