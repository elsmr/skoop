import { toJsonSchema } from "@valibot/to-json-schema";
import { ConfigSchema, SCHEMA_URL } from "../src/config";

// JSON Schema for config.toml, consumed by Taplo (VS Code "Even Better
// TOML", Zed, Helix, Neovim) via the `#:schema` line init writes.
// `bun run schema` regenerates; config.test.ts fails when it is stale.
export const configJsonSchema = () => ({
  $schema: "http://json-schema.org/draft-07/schema#",
  $id: SCHEMA_URL,
  title: "skoop config.toml",
  ...toJsonSchema(ConfigSchema, { errorMode: "ignore" }),
});

if (import.meta.main) {
  await Bun.write(
    new URL("../../../schema/config.json", import.meta.url),
    `${JSON.stringify(configJsonSchema(), null, 2)}\n`,
  );
  console.log("wrote schema/config.json");
}
