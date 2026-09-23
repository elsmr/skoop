import { expect, test } from "bun:test";
import { parseConfig, publicUrl } from "./index";

const cfg = (daemon: Record<string, unknown>) =>
  parseConfig({ library: { movies: "/m", series: "/s" }, daemon })._unsafeUnwrap();

test("publicUrl: first origin wins, an explicit listen host is kept, 0.0.0.0 becomes a reachable address", () => {
  expect(publicUrl(cfg({ origins: ["https://skoop.example.com/", "http://10.0.0.2:5700"] }))).toBe(
    "https://skoop.example.com",
  );
  expect(publicUrl(cfg({ listen: "192.168.1.5:5700" }))).toBe("http://192.168.1.5:5700");
  expect(publicUrl(cfg({ listen: "0.0.0.0:5700" }))).toMatch(/^http:\/\/(\d+\.\d+\.\d+\.\d+|localhost):5700$/);
  expect(publicUrl(cfg({ listen: "0.0.0.0:5700" }))).not.toContain("0.0.0.0");
});
