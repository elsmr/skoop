import { expect, test } from "bun:test";
import { type Command, EXIT, meant, resolve, run } from "./main";
import { okAsync } from "@skoop/std/result";

const leaf = (name: string): Command => ({ name, summary: `${name} it`, run: () => okAsync(EXIT.ok) });
const daemon: Command = { ...leaf("daemon"), subcommands: [leaf("install")] };
const library: Command = { name: "library", summary: "on disk", subcommands: [leaf("organize")] };
const follow: Command = { ...leaf("follow"), args: "<title>", subcommands: [leaf("ls"), leaf("rm")] };

const outcome = async (...argv: string[]) =>
  (await run([daemon, library, follow], argv)).match(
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

test("a mistyped command points at the one meant, at the top and inside a group", async () => {
  expect((await outcome("daemno")).text).toBe("unknown command 'skoop daemno': did you mean 'skoop daemon'?");
  expect((await outcome("library", "organise")).text).toContain("did you mean 'skoop library organize'?");
  expect((await outcome("daemon", "instal")).code).toBe(EXIT.usage);
});

test("a word meant as a subcommand is not taken for a title", async () => {
  expect(await outcome("follow", "list")).toMatchObject({
    code: EXIT.usage,
    text: expect.stringContaining("did you mean 'skoop follow ls'?"),
  });
  expect((await outcome("follow", "Delete")).text).toContain("did you mean 'skoop follow rm'?");
});

test("near misses are hints only where the word cannot be a title", () => {
  expect(meant("chek", ["check"], true)).toBe("check");
  expect(meant("chuck", ["check"], false)).toBeUndefined();
  expect(meant("us", ["ls"], true)).toBeUndefined();
});
