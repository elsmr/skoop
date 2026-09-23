import { expect, test } from "bun:test";
import { okAsync } from "@skoop/core";
import { type Command, EXIT, resolve, run } from "./main";

const leaf = (name: string): Command => ({ name, summary: `${name} it`, run: () => okAsync(EXIT.ok) });
const daemon: Command = { ...leaf("daemon"), subcommands: [leaf("install")] };
const library: Command = { name: "library", summary: "on disk", subcommands: [leaf("organize")] };

const outcome = async (...argv: string[]) =>
  (await run([daemon, library], argv)).match(
    (code) => ({ code, text: "" }),
    (f) => ({ code: f.cause, text: f.message }),
  );

test("a subcommand resolves under its full name with the rest as its args", () => {
  expect(resolve([daemon], ["daemon", "install", "--print"])).toMatchObject({
    cmd: { name: "daemon install" },
    rest: ["--print"],
  });
  expect(resolve([daemon], ["daemon", "--verbose"])).toMatchObject({ cmd: { name: "daemon" }, rest: ["--verbose"] });
});

test("a bare group prints its help; an unknown subcommand is a usage error", async () => {
  expect(await outcome("library")).toMatchObject({ code: EXIT.ok, text: expect.stringContaining("organize") });
  expect(await outcome("library", "bogus")).toMatchObject({
    code: EXIT.usage,
    text: expect.stringContaining("unknown command 'skoop library bogus'"),
  });
  expect((await outcome("daemon", "bogus")).code).toBe(EXIT.usage);
});

test("help on a subcommand is its own", async () => {
  expect((await outcome("daemon", "install", "--help")).text).toStartWith("usage: skoop daemon install [options]");
});
