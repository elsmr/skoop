import { expect, test } from "bun:test";
import { rebranded, strings } from "./windows-version";

// The version resource of an exe that Bun 1.4.5 compiled for Windows, gzipped.
const BUN = Bun.gunzipSync(
  Buffer.from(
    "H4sIAAAAAAAAE23SYWrUUBTF8V9kKroPQRGZRBhB/SJoLQzIjDiSryVN4zgyTUKSit2FS3EDbsDF6A5Ecm3rTPF+yEvyzjvnf7nv660ZcivHcq+9szK3tHBsbuHI0ljfJ79+k5hIcHC9vohdJsbd/fqZjP9WBp2N2tqRja3KXO2DBj9Ck5nJPIv1RIYsEq70hyq9Mnxag41GHRkvncfbI7d39LlKp9/RPTY1M/UED8J7ZBhCVytsLRTOVDi59HzqjsQyUtfRwai7yqhv6KcqX+L7r/9bncapc6Vhx/0fcxbM+7r8Bvku90MHEq80zrQKtYs936XPwTVW577EG5V1UI+nWheXvXw0EM9Bq/dcKr3uo4yE1KlGqZdqg/GTKhhTWxtlZI2k42THOow7kCt0/5k09+KWvNcFe2+r2Jvl3cm3yR84CJExkAIAAA==",
    "base64",
  ),
);

test("the version info names Skoop and its version, and nothing of Bun", () => {
  expect(strings(BUN)).toMatchObject({ FileDescription: "Bun", ProductName: "Bun", CompanyName: "Oven" });
  const ours = rebranded(BUN, "1.12.3");
  expect(strings(ours)).toEqual({
    FileDescription: "Skoop",
    FileVersion: "1.12.3",
    InternalName: "skoop",
    OriginalFilename: "skoop.exe",
    ProductName: "Skoop",
    ProductVersion: "1.12.3",
    CompanyName: "Skoop",
    LegalCopyright: "MIT License",
  });
  // The numbers Windows compares, after the header, the key and the signature.
  const fixed = new DataView(ours.buffer, ours.byteOffset + 40);
  expect([10, 8, 14, 12].map((at) => fixed.getUint16(at, true))).toEqual([1, 12, 3, 0]);
  expect(ours.length).toBeLessThanOrEqual(BUN.length);
});
