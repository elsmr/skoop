import { expect, test } from "bun:test";
import { keyLabels, playerShortcut, SHORTCUTS } from "./keys";

const press = (key: string, mods: Partial<Record<"shiftKey" | "metaKey" | "ctrlKey" | "altKey", boolean>> = {}) =>
  playerShortcut({ key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...mods });

test("every key of the player's does one thing", () => {
  expect(press(" ")).toBe("player.play");
  expect(press("j")).toBe("player.skip");
  expect(press("7")).toBe("player.tenth");
  expect(press("n")).toBe("player.next");
  expect(press("p")).toBe("player.pip");
  expect(press("i")).toBe("player.mini");
  expect(press("Escape")).toBe("player.close");
  const keys = SHORTCUTS.filter((s) => s.group === "player" && s.id !== "player.focus").flatMap((s) => s.keys);
  expect(new Set(keys).size).toBe(keys.length);
});

test("C opens the subtitles and Shift+C turns them on or off, whatever Caps Lock says", () => {
  expect(press("c")).toBe("player.subtitles");
  expect(press("C")).toBe("player.subtitles");
  expect(press("C", { shiftKey: true })).toBe("player.subtitlesOnOff");
});

test("+ works with and without its Shift; a browser's chord and the old speed keys are not the player's", () => {
  expect(press("+", { shiftKey: true })).toBe("player.subtitleSize");
  expect(press("=")).toBe("player.subtitleSize");
  expect(press("f", { metaKey: true })).toBeUndefined();
  expect(press("<", { shiftKey: true })).toBeUndefined();
});

test("a chord reads as its keys, + itself included", () => {
  expect(keyLabels("Shift+c")).toEqual(["⇧", "C"]);
  expect(keyLabels("+")).toEqual(["+"]);
  expect(keyLabels("ArrowLeft")).toEqual(["←"]);
});
