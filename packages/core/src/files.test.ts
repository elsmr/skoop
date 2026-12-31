import { expect, test } from "bun:test";
import { chmod, mkdtemp, readdir, rm, stat, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { patient, replaceFile } from "./files";
import { hold } from "./test";

const windows = process.platform === "win32";
const dir = () => mkdtemp(join(tmpdir(), "skoop-files-"));

test("replaceFile: two at once leave one of the two whole, and nothing beside it", async () => {
  const d = await dir();
  const path = join(d, "new", "a.json");
  const texts = ["a", "b"].map((c) => c.repeat(500_000));
  await Promise.all(texts.map((t) => replaceFile(path, t)));
  expect(texts).toContain(await Bun.file(path).text());
  expect(await readdir(join(d, "new"))).toEqual(["a.json"]);
});

test("replaceFile: one that cannot be written leaves nothing beside it", async () => {
  const d = await dir();
  await Bun.write(join(d, "taken", "x"), "x");
  expect(await replaceFile(join(d, "taken"), "text").catch(() => "failed")).toBe("failed");
  expect(await readdir(d)).toEqual(["taken"]);
});

test.skipIf(windows)("replaceFile: the mode stays, and a link stays a link to the new text", async () => {
  const d = await dir();
  const [file, link] = [join(d, "config.toml"), join(d, "link.toml")];
  await Bun.write(file, "old");
  await chmod(file, 0o600);
  await symlink(file, link);
  await replaceFile(link, "new");
  expect(await Bun.file(file).text()).toBe("new");
  expect((await stat(file)).mode & 0o777).toBe(0o600);
});

test.skipIf(windows || process.getuid?.() === 0)(
  "replaceFile: a file whose folder is not ours to write in is written in place",
  async () => {
    const d = await dir();
    await Bun.write(join(d, "config.toml"), "old");
    await chmod(d, 0o555);
    await replaceFile(join(d, "config.toml"), "new");
    await chmod(d, 0o755);
    expect(await Bun.file(join(d, "config.toml")).text()).toBe("new");
    expect(await readdir(d)).toEqual(["config.toml"]);
  },
);

test.skipIf(!windows)("a file held for a moment is replaced and deleted once it is let go", async () => {
  const path = join(await dir(), "a.en.srt");
  await Bun.write(path, "old");
  await hold(path, 300);
  await replaceFile(path, "new");
  expect(await Bun.file(path).text()).toBe("new");
  await hold(path, 300);
  await patient(() => rm(path));
  expect(await Bun.file(path).exists()).toBe(false);
});

test.skipIf(!windows)(
  "a file held for long keeps what it had, with nothing beside it",
  async () => {
    const d = await dir();
    await Bun.write(join(d, "a.en.srt"), "old");
    const release = await hold(join(d, "a.en.srt"), 60_000);
    expect(await replaceFile(join(d, "a.en.srt"), "new").catch(() => "failed")).toBe("failed");
    await release();
    expect(await Bun.file(join(d, "a.en.srt")).text()).toBe("old");
    expect(await readdir(d)).toEqual(["a.en.srt"]);
  },
  20_000,
);
