import { expect, test } from "bun:test";
import { join } from "node:path";
import { unwrap } from "@skoop/std/test";
import { generate } from "./tokens";

test("the generated files are what tokens/*.json generates", async () => {
  for (const [path, text] of Object.entries(unwrap(generate()))) {
    expect(await Bun.file(join(import.meta.dir, "..", path)).text()).toBe(text);
  }
});
