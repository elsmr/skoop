import { expect, test } from "bun:test";
import { ago } from "./status";

test("relative time rounds down and falls back to a date", () => {
  const now = Temporal.Instant.from("2026-09-14T21:00:00Z");
  const at = (secs: number) => now.subtract({ seconds: secs });
  expect(ago(at(5), now)).toBe("just now");
  expect(ago(at(90), now)).toBe("1m ago");
  expect(ago(at(3 * 3600 + 59 * 60), now)).toBe("3h ago");
  expect(ago(at(6 * 86400), now)).toBe("6d ago");
  expect(ago("2026-09-01T12:00:00Z", now)).toBe("Sep 1");
  expect(ago("2025-12-31T12:00:00Z", now)).toBe("Dec 31 2025");
});
