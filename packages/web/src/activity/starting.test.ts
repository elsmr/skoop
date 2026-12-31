/* oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- fixtures carry only the fields read here */
import { expect, test } from "bun:test";
import type { Snapshot } from "@skoop/contract";
import { useLive } from "@/api/status";
import { beginStarting, endStarting, starting } from "./starting";

const rows = (...downloads: { id: number; imdbId: string }[]) =>
  useLive.setState({ snapshot: { downloads } as unknown as Snapshot });
const ids = () => starting().map((s) => s.imdbId);

test("a title is starting until a new download of it has a row, or nothing came of it", () => {
  rows({ id: 1, imdbId: "tt1" });
  beginStarting({ imdbId: "tt1", title: "Quiet Signal" });
  beginStarting({ imdbId: "tt1", title: "Quiet Signal" });
  beginStarting({ imdbId: "tt2", title: "Paper Moons" });
  rows({ id: 1, imdbId: "tt1" }, { id: 2, imdbId: "tt3" });
  expect(ids()).toEqual(["tt1", "tt2"]);
  rows({ id: 1, imdbId: "tt1" }, { id: 3, imdbId: "tt1" });
  expect(ids()).toEqual(["tt2"]);
  endStarting("tt2");
  expect(ids()).toEqual([]);
});
