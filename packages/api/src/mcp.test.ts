import { expect, test } from "bun:test";
import { argsOf, tools, withJson } from "./mcp";

test("every tool advertises an object of arguments and a reply schema, under a unique name", () => {
  const names = tools.map((t) => t.op.tool.name);
  expect(new Set(names).size).toBe(names.length);
  for (const { op } of tools) {
    const input = withJson(argsOf(op))["~standard"].jsonSchema.input({ target: "draft-2020-12" });
    const output = withJson(op.output)["~standard"].jsonSchema.output({ target: "draft-2020-12" });
    expect(input.type, op.tool.name).toBe("object");
    expect(Object.keys(output), op.tool.name).not.toEqual(["$schema"]);
  }
});
