import { expect, test } from "bun:test";
import { ops } from "@skoop/contract";
import { fromText, inputOf } from "./ops";

const caller = { userId: 1, origin: "http://localhost", live: () => true };
const season = (n: string) =>
  inputOf(ops.deleteSeason, { params: fromText(ops.deleteSeason.params, { imdb: "tt0000001", n }) }, caller);
const keepFiles = (text: string) =>
  inputOf(
    ops.removeDownload,
    {
      params: fromText(ops.removeDownload.params, { id: "1" }),
      query: fromText(ops.removeDownload.query, { keepFiles: text }),
    },
    caller,
  ).map((input) => input.query);

test("a number in the path is read only from plain decimal text", () => {
  expect(season("1")._unsafeUnwrap().params).toEqual({ imdb: "tt0000001", n: 1 });
  for (const text of ["0x1", "1e2", " 5 ", ""]) expect(season(text).isErr(), JSON.stringify(text)).toBe(true);
});

test("a present flag is true, false or 0 is false, anything else is refused", () => {
  for (const text of ["", "true", "1"]) expect(keepFiles(text)._unsafeUnwrap(), text).toEqual({ keepFiles: true });
  for (const text of ["false", "0"]) expect(keepFiles(text)._unsafeUnwrap(), text).toEqual({ keepFiles: false });
  expect(keepFiles("maybe").isErr()).toBe(true);
});
